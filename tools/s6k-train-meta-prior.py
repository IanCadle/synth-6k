#!/usr/bin/env python3
"""
Synth-6K v5.0 Offline Reptile Foundation NCA Meta-Prior Trainer (tools/s6k-train-meta-prior.py)
- Meta-trains universal foundation NCA weights {H=64 Classic, H=128 Ultra} -> tools/s6k_meta_prior.pt
- STRICT HOLDOUT PROTOCOL:
    1. Trained EXCLUSIVELY on the 29 v4-core materials (ZERO overlap with the 5 unseen v5-torture materials!).
    2. Reads EXCLUSIVELY the left half (x < W/2) of each 4K scan.
- Applies p=0.25 channel-group dropout on g2 read-columns W1[:, 32:48] + mild L2 state damping on unused g2 slots
  so switching any subset of g2 (ch 8..11) to physical outputs (Cutout, Emissive, Anisotropy, Metallic, Thickness)
  at test time adapts cleanly in <= 10.0 s (--mode fast) without g0/g1 feedback shock!
- Runtime stays 100% pure <= 6 KiB / <= 16 KiB .s6k (this .pt file is NEVER shipped or loaded at runtime!).
"""
import argparse
import importlib.util
import json
import math
import os
import random
import time
from pathlib import Path
import torch

torch.backends.cuda.matmul.allow_tf32 = True
torch.backends.cudnn.allow_tf32 = True
torch.backends.cudnn.benchmark = False

ROOT = Path(__file__).resolve().parent.parent
TRAIN_MOD_PATH = ROOT / "tools" / "s6k-train-nca.py"
spec = importlib.util.spec_from_file_location("s6k_train_nca", str(TRAIN_MOD_PATH))
s6k = importlib.util.module_from_spec(spec)
spec.loader.exec_module(s6k)


def preload_v4_core_tasks(core_mats: list, bench_dir: str, vgg_loss, device: str) -> list:
    t0 = time.perf_counter()
    tasks = []
    fast_lights = [s6k.FIB_LIGHTS_8[0], s6k.FIB_LIGHTS_8[1], s6k.FIB_LIGHTS_8[4], s6k.FIB_LIGHTS_8[5]]

    for idx, m in enumerate(core_mats):
        _, blocks_1024, meta_info = s6k.load_left_half_pbr_v5(m, bench_dir, device)
        phys_ch = blocks_1024.shape[1]
        ext_count = phys_ch - 8
        out_mean = blocks_1024[:, :8].mean(dim=(0, 2, 3))
        out_std = blocks_1024[:, :8].std(dim=(0, 2, 3)).clamp_min(1e-3)
        if ext_count > 0:
            ext_mean = blocks_1024[:, 8:phys_ch].mean(dim=(0, 2, 3))
            ext_std = blocks_1024[:, 8:phys_ch].std(dim=(0, 2, 3)).clamp_min(1e-3)
            full_mean = torch.cat([out_mean, ext_mean], dim=0)
            full_std = torch.cat([out_std, ext_std], dim=0)
        else:
            ext_mean = torch.zeros(0, device=device)
            ext_std = torch.ones(0, device=device)
            full_mean, full_std = out_mean, out_std

        pyr_512 = torch.nn.functional.avg_pool2d(blocks_1024, 2)
        pyr_256 = torch.nn.functional.avg_pool2d(blocks_1024, 4)
        pyr_128 = torch.nn.functional.avg_pool2d(blocks_1024, 8)
        pyr_64 = torch.nn.functional.avg_pool2d(blocks_1024, 16)

        harmonics = s6k.detect_multi_harmonic_lattice(pyr_512, meta_info["slots"])
        ramp_t = torch.tensor(meta_info["emissiveRamp"], dtype=torch.float32, device=device)

        ref_cache = {}
        for sz, pyr in ((64, pyr_64), (128, pyr_128), (256, pyr_256)):
            max_l = 30 if sz == 256 else 21
            r_nrm_all = ((pyr[:, :phys_ch] - full_mean.view(1, phys_ch, 1, 1)) / full_std.view(1, phys_ch, 1, 1)).half()
            r_dec_all = s6k.decode_ref_dict(pyr, meta_info, ramp_t)
            meta_rigs = []
            v_batches = []
            for li in range(2):
                ldir = fast_lights[li * 2]
                ld_o = fast_lights[li * 2 + 1]
                r_sub = {k: (v[li:li + 1] if v is not None else None) for k, v in r_dec_all.items()}
                v_batches.append(torch.cat(s6k.build_views_from_decoded(r_sub, meta_info, ldir, ld_o, fast_compact=True, view_rot=li), dim=0))
                meta_rigs.append((ldir, ld_o, r_nrm_all[li:li + 1], li))
            s_entries = vgg_loss.precompute_sorted_ref_batch(v_batches, max_layer=max_l)
            ref_cache[sz] = [(*mr, se, max_l) for mr, se in zip(meta_rigs, s_entries)]

        c512 = pyr_512[0:1, :, 64:64 + 160, 64:64 + 160]
        n512 = ((c512[:, :phys_ch] - full_mean.view(1, phys_ch, 1, 1)) / full_std.view(1, phys_ch, 1, 1)).half()
        d512 = s6k.decode_ref_dict(c512, meta_info, ramp_t)
        v512 = torch.cat(s6k.build_views_from_decoded(d512, meta_info, fast_lights[0], fast_lights[1], fast_compact=True, view_rot=0), dim=0)
        s512 = vgg_loss.precompute_sorted_ref_batch([v512], max_layer=12)[0]
        ref_cache[512] = [(fast_lights[0], fast_lights[1], n512, 0, s512, 12)]

        tasks.append({
            "id": m["id"],
            "meta_info": meta_info,
            "phys_ch": phys_ch,
            "ext_count": ext_count,
            "out_mean": out_mean.tolist(),
            "out_std": out_std.tolist(),
            "ext_mean": ext_mean.tolist(),
            "ext_std": ext_std.tolist(),
            "harmonics": harmonics,
            "ref_cache": ref_cache,
        })
        del blocks_1024, pyr_512, pyr_256, pyr_128, pyr_64

    torch.cuda.synchronize()
    print(f"Preloaded {len(tasks)} strictly v4-core tasks + VGG sorted banks in {time.perf_counter()-t0:.2f}s", flush=True)
    return tasks


def make_g2_column_dropout_mask(hidden_h: int, ext_count: int, p_drop: float, device: str) -> torch.Tensor:
    """Drops random unused g2 perception 4-column blocks W1[:, 32+4*c : 36+4*c] with prob p_drop."""
    mask = torch.ones((1, 64), device=device, dtype=torch.float32)
    keep_prob = 1.0 - p_drop
    for c in range(ext_count, 4):
        if random.random() < p_drop:
            mask[0, 32 + 4 * c:36 + 4 * c] = 0.0
        else:
            mask[0, 32 + 4 * c:36 + 4 * c] = 1.0 / keep_prob
    return mask


def train_reptile_for_width(hidden_h: int, tasks: list, vgg_loss, meta_epochs: int = 75,
                            tasks_per_step: int = 4, inner_steps: int = 14, device: str = "cuda") -> dict:
    t0 = time.perf_counter()
    w_bits = 8 if hidden_h >= 128 else 7
    level_steps = [10, 8, 6, 6, 6, 4, 4, 4]

    # Meta-parameters in universal standardized PBR state space
    g = torch.Generator(device=device)
    g.manual_seed(5000 + hidden_h)
    meta_W1 = torch.randn((hidden_h, 64), generator=g, device=device, dtype=torch.float32) * (1.0 / math.sqrt(64.0))
    meta_W2 = torch.zeros((16, hidden_h), device=device, dtype=torch.float32)
    meta_E = torch.zeros((8, hidden_h), device=device, dtype=torch.float32)
    meta_tb = torch.zeros((hidden_h,), device=device, dtype=torch.float32)
    meta_ns = torch.full((8, 16), 0.32, device=device, dtype=torch.float32)
    meta_ns[0, :] = 0.85
    meta_ns[1:, :8] = 0.10
    meta_ns[7, :8] = 0.06

    rng = random.Random(202605 + hidden_h)
    task_order = list(range(len(tasks)))

    for ep in range(meta_epochs):
        if (ep * tasks_per_step) % len(tasks) < tasks_per_step:
            rng.shuffle(task_order)
        base_idx = (ep * tasks_per_step) % len(tasks)
        batch_indices = [task_order[(base_idx + k) % len(tasks)] for k in range(tasks_per_step)]

        d_W1 = torch.zeros_like(meta_W1)
        d_W2 = torch.zeros_like(meta_W2)
        d_E = torch.zeros_like(meta_E)
        d_tb = torch.zeros_like(meta_tb)
        d_ns = torch.zeros_like(meta_ns)
        mean_loss = 0.0

        for tidx in batch_indices:
            tk = tasks[tidx]
            mi = tk["meta_info"]
            model = s6k.MultiScalePbrNcaV5(
                hidden_h=hidden_h, num_levels=8, weight_bits=w_bits,
                out_mean=tk["out_mean"], out_std=tk["out_std"],
                channel_mask=mi["channelMask"], ext_mean=tk["ext_mean"], ext_std=tk["ext_std"],
                harmonics=tk["harmonics"], alpha_cutoff=mi["alphaCutoff"],
                alpha_slope=mi["alphaSlope"], alpha_coverage0=mi["alphaCoverage0"],
                emissive_intensity=mi["emissiveIntensity"], emissive_ramp=mi["emissiveRamp"],
                device=device,
            )
            with torch.no_grad():
                model.W1.copy_(meta_W1)
                model.W2.copy_(meta_W2)
                model.E.copy_(meta_E)
                model.t_bias.copy_(meta_tb)
                model.noise_scale.copy_(meta_ns)

            opt = torch.optim.AdamW(model.parameters(), lr=9e-3, weight_decay=2e-4, fused=True)
            phys_ch = tk["phys_ch"]
            ext_count = tk["ext_count"]

            for st in range(inner_steps):
                opt.zero_grad(set_to_none=True)
                g2_mask = make_g2_column_dropout_mask(hidden_h, ext_count, p_drop=0.25, device=device)
                du = rng.random()
                dv = rng.random()

                with torch.amp.autocast("cuda", dtype=torch.bfloat16):
                    w1, w2, e, tb, ns, ag = model.get_weights(qat=(st >= inner_steps - 3), g2_dropout_mask=g2_mask)

                    def task_scale_loss(x_s, sz, w_v):
                        rig_list = tk["ref_cache"][sz]
                        ld_c, ldo_c, r_nrm, v_rot, s_entry, max_l = rig_list[st % len(rig_list)]
                        syn_dec = model.decode_pbr_v5(x_s)
                        syn_views = s6k.build_views_from_decoded(syn_dec, mi, ld_c, ldo_c, fast_compact=True, view_rot=v_rot)
                        lv = vgg_loss.forward_cached(syn_views, s_entry, max_layer=max_l)
                        lc = s6k.pbr_joint_swd(x_s[:, :phys_ch].float(), r_nrm.float(), n_proj=16)
                        lov = (x_s.float().abs() - 2.6).clamp_min(0.0).pow(2).mean() * 4.0
                        lnh = s6k.normal_height_consistency(syn_dec["nxy"], syn_dec["h"]) * 0.08
                        lg2 = x_s[:, 8 + ext_count:12].float().pow(2).mean() * 0.025 if ext_count < 4 else 0.0
                        return w_v * 2.4 * lv + 0.50 * lc + lov + lnh + lg2

                    if st >= inner_steps - 4 and (st & 1) == 1:
                        with torch.no_grad():
                            x0 = model.run_level(None, 0, level_steps[0], 1, w1, w2, e, tb, ns, ag, du, dv)
                            x1 = model.run_level(x0,   1, level_steps[1], 1, w1, w2, e, tb, ns, ag, du, dv)
                            x2 = model.run_level(x1,   2, level_steps[2], 1, w1, w2, e, tb, ns, ag, du, dv)
                            x3 = model.run_level(x2,   3, level_steps[3], 1, w1, w2, e, tb, ns, ag, du, dv)
                            x4 = model.run_level(x3,   4, level_steps[4], 1, w1, w2, e, tb, ns, ag, du, dv)
                        c4, ox4, oy4 = s6k.random_crop_pair(x4, 88)
                        x5_c = model.run_level(c4, 5, level_steps[5], 1, w1, w2, e, tb, ns, ag,
                                               du, dv, crop_ox=ox4 * 2, crop_oy=oy4 * 2, full_w=512)
                        loss = task_scale_loss(x5_c[:, :, 8:-8, 8:-8], 512, 1.15)
                    elif (st & 3) == 0:
                        x0 = model.run_level(None, 0, level_steps[0], 1, w1, w2, e, tb, ns, ag, du, dv)
                        x1 = model.run_level(x0,   1, level_steps[1], 1, w1, w2, e, tb, ns, ag, du, dv)
                        x2 = model.run_level(x1,   2, level_steps[2], 1, w1, w2, e, tb, ns, ag, du, dv)
                        x3 = model.run_level(x2,   3, level_steps[3], 1, w1, w2, e, tb, ns, ag, du, dv)
                        x4 = model.run_level(x3,   4, level_steps[4], 1, w1, w2, e, tb, ns, ag, du, dv)
                        loss = task_scale_loss(x4, 256, 1.20)
                    elif (st & 3) == 1:
                        with torch.no_grad():
                            x0 = model.run_level(None, 0, level_steps[0], 1, w1, w2, e, tb, ns, ag, du, dv)
                            x1 = model.run_level(x0,   1, level_steps[1], 1, w1, w2, e, tb, ns, ag, du, dv)
                        x2 = model.run_level(x1, 2, level_steps[2], 1, w1, w2, e, tb, ns, ag, du, dv)
                        x3 = model.run_level(x2, 3, level_steps[3], 1, w1, w2, e, tb, ns, ag, du, dv)
                        loss = task_scale_loss(x3, 128, 1.00)
                    else:
                        with torch.no_grad():
                            x0 = model.run_level(None, 0, level_steps[0], 1, w1, w2, e, tb, ns, ag, du, dv)
                            x1 = model.run_level(x0,   1, level_steps[1], 1, w1, w2, e, tb, ns, ag, du, dv)
                            x2 = model.run_level(x1,   2, level_steps[2], 1, w1, w2, e, tb, ns, ag, du, dv)
                            x3 = model.run_level(x2,   3, level_steps[3], 1, w1, w2, e, tb, ns, ag, du, dv)
                        x4 = model.run_level(x3, 4, level_steps[4], 1, w1, w2, e, tb, ns, ag, du, dv)
                        loss = task_scale_loss(x4, 256, 1.20)

                loss.backward()
                torch.nn.utils.clip_grad_norm_(model.parameters(), 2.0)
                opt.step()

            mean_loss += float(loss.item()) / tasks_per_step
            with torch.no_grad():
                d_W1.add_(model.W1 - meta_W1, alpha=1.0 / tasks_per_step)
                d_W2.add_(model.W2 - meta_W2, alpha=1.0 / tasks_per_step)
                d_E.add_(model.E - meta_E, alpha=1.0 / tasks_per_step)
                d_tb.add_(model.t_bias - meta_tb, alpha=1.0 / tasks_per_step)
                d_ns.add_(model.noise_scale.clamp(0.02, 2.0) - meta_ns, alpha=1.0 / tasks_per_step)

        # Cosine Reptile meta step size: 0.36 -> 0.08
        prog = ep / max(meta_epochs - 1, 1)
        eps_meta = 0.08 + 0.5 * (0.36 - 0.08) * (1.0 + math.cos(math.pi * prog))
        with torch.no_grad():
            meta_W1.add_(d_W1, alpha=eps_meta)
            meta_W2.add_(d_W2, alpha=eps_meta)
            # Zero-center unused g2 output rows in meta-prior so only base 8 ch + g3 hidden carry prior bias!
            meta_W2[8:12, :].mul_(0.5)
            meta_E.add_(d_E, alpha=eps_meta)
            meta_tb.add_(d_tb, alpha=eps_meta)
            meta_ns.add_(d_ns, alpha=eps_meta * 0.5).clamp_(0.02, 2.0)

        if (ep + 1) % 15 == 0 or ep == 0:
            print(f"  [Reptile H={hidden_h:3d}] epoch {ep+1:3d}/{meta_epochs} eps={eps_meta:.3f} inner_loss={mean_loss:.4f} ({time.perf_counter()-t0:.1f}s)", flush=True)

    return {
        "W1": meta_W1.detach().half().cpu(),
        "W2": meta_W2.detach().half().cpu(),
        "E": meta_E.detach().half().cpu(),
        "t_bias": meta_tb.detach().half().cpu(),
        "noise_scale": meta_ns.detach().half().cpu(),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bench-dir", default="datasets/pbr-bench")
    ap.add_argument("--out", default="tools/s6k_meta_prior.pt")
    ap.add_argument("--epochs-64", type=int, default=75)
    ap.add_argument("--epochs-128", type=int, default=65)
    ap.add_argument("--inner-steps", type=int, default=14)
    args = ap.parse_args()

    bench_dir = str(Path(args.bench_dir) if os.path.isabs(args.bench_dir) else (ROOT / args.bench_dir))
    out_path = Path(args.out) if os.path.isabs(args.out) else (ROOT / args.out)
    device = "cuda" if torch.cuda.is_available() else "cpu"

    man = json.loads((Path(bench_dir) / "manifest.json").read_text(encoding="utf-8"))
    core_mats = [
        m for m in man["materials"]
        if m.get("suite", "v4-core") == "v4-core" and m["id"] not in s6k.TORTURE_IDS
    ]
    assert len(core_mats) == 29, f"Expected exactly 29 v4-core materials, got {len(core_mats)}"
    assert all(m["id"] not in s6k.TORTURE_IDS for m in core_mats), "Torture-test leakage detected!"

    print(f"=== Synth-6K v5.0 Reptile Foundation Meta-Prior Training on {torch.cuda.get_device_name(0)} ===", flush=True)
    print(f"Strictly holding out 5 v5-torture materials: {sorted(s6k.TORTURE_IDS)}", flush=True)

    vgg_loss = s6k.VggSwdLossV5(device)
    s6k.warmup_cuda_jit(vgg_loss, 64, device)
    s6k.warmup_cuda_jit(vgg_loss, 128, device)
    tasks = preload_v4_core_tasks(core_mats, bench_dir, vgg_loss, device)

    prior_64 = train_reptile_for_width(64, tasks, vgg_loss, meta_epochs=args.epochs_64, inner_steps=args.inner_steps, device=device)
    prior_128 = train_reptile_for_width(128, tasks, vgg_loss, meta_epochs=args.epochs_128, inner_steps=args.inner_steps, device=device)

    payload = {
        "version": 5,
        "holdoutProtocol": "Trained strictly on left half (x < W/2) of 29 v4-core scans; 0 overlap with 5 unseen v5-torture scans.",
        "trainedOnIds": [m["id"] for m in core_mats],
        "excludedTortureIds": sorted(s6k.TORTURE_IDS),
        "priors": {
            "64": prior_64,
            "128": prior_128,
        },
    }
    out_path.parent.mkdir(parents=True, exist_ok=True)
    torch.save(payload, str(out_path))
    sz_kb = out_path.stat().st_size / 1024.0
    print(f"Saved universal Reptile foundation prior -> {out_path} ({sz_kb:.1f} KiB)", flush=True)


if __name__ == "__main__":
    main()
