#!/usr/bin/env python3
"""
Pure-stdlib Stage 1 training schedule for Synth-6K v6.1+ (tools/s6k_schedule.py).

Eliminates modulo-aliasing between power-of-two bitmasks (it & 1, it & 3, it & 7,
it & 15, it & 31) by maintaining independent counters for:
  - 4K strided sub-pixel phases (`ph4k_idx` -> all 16/16 phases evenly)
  - 1K PBR relight steps (`pbr1k_idx` -> all 4/4 quadrants + all 8/8 lights +
    all 32 (quadrant, light) pairs evenly in both 1K and 4K modes)
  - VGG perceptual steps (`vgg_idx` with odd coprime cadence -> all 4/4 quadrants
    and rotating 256^2 sub-slices evenly in both 1K and 4K modes)
  - MS-SSIM steps (`ssim_idx` -> parity-flipped 50% cadence in 1K mode and every
    1K step in 4K mode so all 4/4 quadrants get balanced MS-SSIM coverage)

Zero PyTorch / NumPy / CUDA imports so CI can import and test this module directly
on standard CPU-only Python runners.
"""
import argparse
import json
from dataclasses import dataclass
from typing import Optional, Tuple

QUAD_SLICES: Tuple[Tuple[int, int], ...] = (
    (0, 0),
    (0, 512),
    (512, 0),
    (512, 512),
)

VGG_SUB_SLICES: Tuple[Tuple[int, int], ...] = (
    (0, 0),
    (0, 256),
    (256, 0),
    (256, 256),
)


@dataclass(frozen=True)
class Stage1Step:
    it: int
    is_4k_step: bool
    q_mode: str
    qat_mlp: bool
    ph16: Optional[int]
    px_s: Optional[int]
    py_s: Optional[int]
    quad_idx: Optional[int]
    q_slice: Optional[Tuple[int, int]]
    li_a: Optional[int]
    li_b: Optional[int]
    run_vgg: bool
    vgg_sub_slice: Optional[Tuple[int, int]]
    run_ssim: bool


@dataclass
class Stage1ScheduleCounters:
    stage1_steps: int
    use_4k_supervision: bool = False
    t_ste: Optional[int] = None
    vgg_period_1k: int = 31
    vgg_period_4k: int = 5
    ph4k_idx: int = 0
    pbr1k_idx: int = 0
    pbr1k_post_half_idx: int = 0
    vgg_idx: int = 0
    ssim_idx: int = 0

    def __post_init__(self) -> None:
        if self.stage1_steps < 1:
            raise ValueError(f"stage1_steps must be >= 1, got {self.stage1_steps}")
        if self.vgg_period_1k < 1 or (self.vgg_period_1k & 1) == 0:
            raise ValueError(f"vgg_period_1k must be a positive odd integer (coprime to 4), got {self.vgg_period_1k}")
        if self.vgg_period_4k < 1 or (self.vgg_period_4k & 1) == 0:
            raise ValueError(f"vgg_period_4k must be a positive odd integer (coprime to 4), got {self.vgg_period_4k}")
        if self.t_ste is None:
            self.t_ste = int(self.stage1_steps * 0.58)

    def step(self, it: int) -> Stage1Step:
        t_ste = int(self.t_ste)
        half_step = self.stage1_steps // 2
        q_mode = "ste" if it >= t_ste else "cont"
        qat_mlp = (it >= t_ste)
        is_4k_step = bool(self.use_4k_supervision and ((it & 7) != 7))

        if is_4k_step:
            idx4k = self.ph4k_idx
            self.ph4k_idx += 1
            ph16 = idx4k & 15
            py_s = (ph16 >> 2) & 3
            px_s = ph16 & 3
            run_ssim = ((idx4k & 1) == 0)
            if run_ssim:
                self.ssim_idx += 1
            return Stage1Step(
                it=it,
                is_4k_step=True,
                q_mode=q_mode,
                qat_mlp=qat_mlp,
                ph16=ph16,
                px_s=px_s,
                py_s=py_s,
                quad_idx=None,
                q_slice=None,
                li_a=None,
                li_b=None,
                run_vgg=False,
                vgg_sub_slice=None,
                run_ssim=run_ssim,
            )

        idx1k = self.pbr1k_idx
        self.pbr1k_idx += 1
        quad_idx = idx1k & 3
        q_slice = QUAD_SLICES[quad_idx]

        if it >= t_ste:
            li_a = 0
            li_b = 2
        else:
            # Every 8 consecutive 1K steps hit all 8 lights; every 32 steps hit all
            # 4x8 = 32 (quadrant, light) pairs exactly once with zero mod-4/mod-8 lock.
            li_a = (idx1k + (idx1k >> 3)) & 7
            li_b = (li_a + 2) & 7

        if self.use_4k_supervision:
            # 1K relight runs on 1/8 of steps in 4K mode -> run MS-SSIM on every 1K step
            # so all 4 quadrants get balanced multi-scale structural supervision.
            run_ssim = True
        else:
            # Parity-flipped 50% cadence: fires on 4 of every 8 steps covering quadrants
            # (0, 2, 1, 3) once each per 8 steps instead of locking to even quadrants.
            run_ssim = (((idx1k + (idx1k >> 2)) & 1) == 0)
        if run_ssim:
            self.ssim_idx += 1

        run_vgg = False
        vgg_sub_slice = None
        if it >= half_step:
            post_idx = self.pbr1k_post_half_idx
            self.pbr1k_post_half_idx += 1
            vgg_period = self.vgg_period_4k if self.use_4k_supervision else self.vgg_period_1k
            if (post_idx % vgg_period) == 0:
                run_vgg = True
                sub_idx = (self.vgg_idx >> 2) & 3
                vgg_sub_slice = VGG_SUB_SLICES[sub_idx]
                self.vgg_idx += 1

        return Stage1Step(
            it=it,
            is_4k_step=False,
            q_mode=q_mode,
            qat_mlp=qat_mlp,
            ph16=None,
            px_s=None,
            py_s=None,
            quad_idx=quad_idx,
            q_slice=q_slice,
            li_a=li_a,
            li_b=li_b,
            run_vgg=run_vgg,
            vgg_sub_slice=vgg_sub_slice,
            run_ssim=run_ssim,
        )


def simulate_stage1_schedule(
    stage1_steps: int,
    use_4k_supervision: bool = False,
    t_ste: Optional[int] = None,
) -> dict:
    sched = Stage1ScheduleCounters(
        stage1_steps=stage1_steps,
        use_4k_supervision=use_4k_supervision,
        t_ste=t_ste,
    )
    half_step = stage1_steps // 2

    steps_4k = 0
    steps_1k = 0
    phase_counts = [0] * 16
    ssim_4k_count = 0
    quad_counts = [0] * 4
    vgg_quad_counts = [0] * 4
    vgg_sub_counts = [0] * 4
    vgg_pre_half_count = 0
    ssim_quad_counts = [0] * 4
    light_a_counts = [0] * 8
    light_b_counts = [0] * 8
    quad_light_a_counts = [[0] * 8 for _ in range(4)]
    post_ste_light_pairs = set()

    for it in range(stage1_steps):
        st = sched.step(it)
        if st.is_4k_step:
            steps_4k += 1
            phase_counts[st.ph16] += 1
            if st.run_ssim:
                ssim_4k_count += 1
        else:
            steps_1k += 1
            quad_counts[st.quad_idx] += 1
            if st.run_ssim:
                ssim_quad_counts[st.quad_idx] += 1
            if st.run_vgg:
                if it < half_step:
                    vgg_pre_half_count += 1
                vgg_quad_counts[st.quad_idx] += 1
                vgg_sub_counts[VGG_SUB_SLICES.index(st.vgg_sub_slice)] += 1
            if it < sched.t_ste:
                light_a_counts[st.li_a] += 1
                light_b_counts[st.li_b] += 1
                quad_light_a_counts[st.quad_idx][st.li_a] += 1
            else:
                post_ste_light_pairs.add((st.li_a, st.li_b))

    return {
        "stage1_steps": stage1_steps,
        "use_4k_supervision": use_4k_supervision,
        "t_ste": sched.t_ste,
        "steps_4k": steps_4k,
        "steps_1k": steps_1k,
        "phase_counts": phase_counts,
        "ssim_4k_count": ssim_4k_count,
        "quad_counts": quad_counts,
        "vgg_total": sum(vgg_quad_counts),
        "vgg_quad_counts": vgg_quad_counts,
        "vgg_sub_counts": vgg_sub_counts,
        "vgg_pre_half_count": vgg_pre_half_count,
        "ssim_1k_total": sum(ssim_quad_counts),
        "ssim_quad_counts": ssim_quad_counts,
        "light_a_counts": light_a_counts,
        "light_b_counts": light_b_counts,
        "quad_light_a_counts": quad_light_a_counts,
        "post_ste_light_pairs": sorted([list(p) for p in post_ste_light_pairs]),
        "counters": {
            "ph4k_idx": sched.ph4k_idx,
            "pbr1k_idx": sched.pbr1k_idx,
            "vgg_idx": sched.vgg_idx,
            "ssim_idx": sched.ssim_idx,
        },
    }


def main() -> None:
    ap = argparse.ArgumentParser(description="Inspect Synth-6K Stage 1 schedule coverage statistics.")
    ap.add_argument("--steps", type=int, default=580)
    ap.add_argument("--mode", choices=["1k", "4k"], default="4k")
    ap.add_argument("--t-ste", type=int, default=None)
    args = ap.parse_args()
    stats = simulate_stage1_schedule(
        stage1_steps=args.steps,
        use_4k_supervision=(args.mode == "4k"),
        t_ste=args.t_ste,
    )
    print(json.dumps(stats))


if __name__ == "__main__":
    main()
