struct BcnCfg_std140_0
{
    @align(16) dims_0 : vec4<u32>,
};

@binding(0) @group(0) var<uniform> u_bcn_0 : BcnCfg_std140_0;
@binding(1) @group(0) var src0_0 : texture_2d<f32>;

@binding(2) @group(0) var src1_0 : texture_2d<f32>;

@binding(3) @group(0) var dst0_0 : texture_storage_2d<rgba8unorm, write>;

@binding(4) @group(0) var dst1_0 : texture_storage_2d<rgba8unorm, write>;

@binding(5) @group(0) var<storage, read_write> bcOut0_0 : array<vec4<u32>>;

@binding(6) @group(0) var<storage, read_write> bcOut1_0 : array<vec4<u32>>;

var<private> W3_F_0 : array<f32, i32(8)> = array<f32, i32(8)>( 0.0f, 9.0f, 18.0f, 27.0f, 37.0f, 46.0f, 55.0f, 64.0f );
var<private> W2_F_0 : array<f32, i32(4)> = array<f32, i32(4)>( 0.0f, 21.0f, 43.0f, 64.0f );
var<private> W4_F_0 : array<f32, i32(16)> = array<f32, i32(16)>( 0.0f, 4.0f, 9.0f, 13.0f, 17.0f, 21.0f, 26.0f, 30.0f, 34.0f, 38.0f, 43.0f, 47.0f, 51.0f, 55.0f, 60.0f, 64.0f );
fn rsqrt_0( x_0 : f32) -> f32
{
    return 1.0f / sqrt(x_0);
}

fn s2l_0( s_in_0 : vec3<f32>) -> vec3<f32>
{
    var s_0 : vec3<f32> = clamp(s_in_0, vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
    var hi_0 : vec3<f32> = pow(max((s_0 + vec3<f32>(0.05499999970197678f)) / vec3<f32>(1.0549999475479126f), vec3<f32>(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), vec3<f32>(2.40000009536743164f, 2.40000009536743164f, 2.40000009536743164f));
    var lo_0 : vec3<f32> = s_0 / vec3<f32>(12.92000007629394531f);
    var _S1 : f32;
    if((s_0.x) <= 0.04044999927282333f)
    {
        _S1 = lo_0.x;
    }
    else
    {
        _S1 = hi_0.x;
    }
    var _S2 : f32;
    if((s_0.y) <= 0.04044999927282333f)
    {
        _S2 = lo_0.y;
    }
    else
    {
        _S2 = hi_0.y;
    }
    var _S3 : f32;
    if((s_0.z) <= 0.04044999927282333f)
    {
        _S3 = lo_0.z;
    }
    else
    {
        _S3 = hi_0.z;
    }
    return vec3<f32>(_S1, _S2, _S3);
}

fn unpack_n_0( xy01_0 : vec2<f32>) -> vec3<f32>
{
    var xy_0 : vec2<f32> = xy01_0 * vec2<f32>(2.0f) - vec2<f32>(1.0f);
    return normalize(vec3<f32>(xy_0.x, xy_0.y, sqrt(max(1.0f - dot(xy_0, xy_0), 0.00999999977648258f))));
}

fn disk_clamp_0( xy_1 : vec2<f32>) -> vec2<f32>
{
    var l_0 : f32 = length(xy_1);
    var _S4 : vec2<f32>;
    if(l_0 > 0.95999997854232788f)
    {
        _S4 = xy_1 * vec2<f32>((0.95999997854232788f / max(l_0, 1.00000001168609742e-07f)));
    }
    else
    {
        _S4 = xy_1;
    }
    return _S4;
}

fn l2s_0( c_in_0 : vec3<f32>) -> vec3<f32>
{
    var c_0 : vec3<f32> = clamp(c_in_0, vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
    var hi_1 : vec3<f32> = vec3<f32>(1.0549999475479126f) * pow(max(c_0, vec3<f32>(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), vec3<f32>(0.4166666567325592f, 0.4166666567325592f, 0.4166666567325592f)) - vec3<f32>(0.05499999970197678f);
    var lo_1 : vec3<f32> = c_0 * vec3<f32>(12.92000007629394531f);
    var _S5 : f32;
    if((c_0.x) <= 0.00313080009073019f)
    {
        _S5 = lo_1.x;
    }
    else
    {
        _S5 = hi_1.x;
    }
    var _S6 : f32;
    if((c_0.y) <= 0.00313080009073019f)
    {
        _S6 = lo_1.y;
    }
    else
    {
        _S6 = hi_1.y;
    }
    var _S7 : f32;
    if((c_0.z) <= 0.00313080009073019f)
    {
        _S7 = lo_1.z;
    }
    else
    {
        _S7 = hi_1.z;
    }
    return vec3<f32>(_S5, _S6, _S7);
}

@compute
@workgroup_size(8, 8, 1)
fn cs_mip_joint(@builtin(global_invocation_id) gid_0 : vec3<u32>)
{
    var dstH_0 : u32 = u_bcn_0.dims_0.y;
    var _S8 : bool;
    if((gid_0.x) >= (u_bcn_0.dims_0.x))
    {
        _S8 = true;
    }
    else
    {
        _S8 = (gid_0.y) >= dstH_0;
    }
    if(_S8)
    {
        return;
    }
    var m_0 : vec2<i32> = vec2<i32>(i32(u_bcn_0.dims_0.z) - i32(1), i32(u_bcn_0.dims_0.w) - i32(1));
    var _S9 : vec2<u32> = gid_0.xy;
    var _S10 : vec2<i32> = vec2<i32>(_S9 * vec2<u32>(u32(2)));
    var _S11 : vec3<i32> = vec3<i32>(min(_S10, m_0), i32(0));
    var a00_0 : vec4<f32> = (textureLoad((src0_0), ((_S11)).xy, ((_S11)).z));
    var _S12 : vec3<i32> = vec3<i32>(min(_S10 + vec2<i32>(i32(1), i32(0)), m_0), i32(0));
    var a10_0 : vec4<f32> = (textureLoad((src0_0), ((_S12)).xy, ((_S12)).z));
    var _S13 : vec3<i32> = vec3<i32>(min(_S10 + vec2<i32>(i32(0), i32(1)), m_0), i32(0));
    var a01_0 : vec4<f32> = (textureLoad((src0_0), ((_S13)).xy, ((_S13)).z));
    var _S14 : vec3<i32> = vec3<i32>(min(_S10 + vec2<i32>(i32(1), i32(1)), m_0), i32(0));
    var a11_0 : vec4<f32> = (textureLoad((src0_0), ((_S14)).xy, ((_S14)).z));
    var n00_0 : vec4<f32> = (textureLoad((src1_0), ((_S11)).xy, ((_S11)).z));
    var n10_0 : vec4<f32> = (textureLoad((src1_0), ((_S12)).xy, ((_S12)).z));
    var n01_0 : vec4<f32> = (textureLoad((src1_0), ((_S13)).xy, ((_S13)).z));
    var n11_0 : vec4<f32> = (textureLoad((src1_0), ((_S14)).xy, ((_S14)).z));
    var _S15 : vec3<f32> = vec3<f32>(0.25f);
    var avg_N_0 : vec3<f32> = _S15 * (unpack_n_0(n00_0.xy) + unpack_n_0(n10_0.xy) + unpack_n_0(n01_0.xy) + unpack_n_0(n11_0.xy));
    var len_N_0 : f32 = clamp(length(avg_N_0), 0.15000000596046448f, 1.0f);
    var nxy_c_0 : vec2<f32> = disk_clamp_0((avg_N_0 / vec3<f32>(len_N_0)).xy);
    var r_avg_0 : f32 = 0.25f * (a00_0.w + a10_0.w + a01_0.w + a11_0.w);
    var ao_avg_0 : f32 = 0.25f * (n00_0.z + n10_0.z + n01_0.z + n11_0.z);
    var h_avg_0 : f32 = 0.25f * (n00_0.w + n10_0.w + n01_0.w + n11_0.w);
    textureStore((dst0_0), (_S9), (vec4<f32>(l2s_0(_S15 * (s2l_0(a00_0.xyz) + s2l_0(a10_0.xyz) + s2l_0(a01_0.xyz) + s2l_0(a11_0.xyz))), clamp(pow(clamp(r_avg_0 * r_avg_0 * r_avg_0 * r_avg_0 + 0.5f * (max(1.0f - len_N_0, 0.0f) / max(len_N_0, 0.25f)), 0.00202500005252659f, 0.9604000449180603f), 0.25f), 0.04500000178813934f, 0.98000001907348633f))));
    textureStore((dst1_0), (_S9), (vec4<f32>(0.5f + 0.5f * nxy_c_0.x, 0.5f + 0.5f * nxy_c_0.y, ao_avg_0, h_avg_0)));
    return;
}

fn or_word_0( w_0 : ptr<function, vec4<u32>>,  idx_0 : u32,  val_0 : u32)
{
    if(idx_0 == u32(0))
    {
        (*w_0)[i32(0)] = (((*w_0)[i32(0)]) | (val_0));
    }
    else
    {
        if(idx_0 == u32(1))
        {
            (*w_0)[i32(1)] = (((*w_0)[i32(1)]) | (val_0));
        }
        else
        {
            if(idx_0 == u32(2))
            {
                (*w_0)[i32(2)] = (((*w_0)[i32(2)]) | (val_0));
            }
            else
            {
                (*w_0)[i32(3)] = (((*w_0)[i32(3)]) | (val_0));
            }
        }
    }
    return;
}

fn put_bits_0( w_1 : ptr<function, vec4<u32>>,  pos_0 : ptr<function, u32>,  val_1 : u32,  nbits_0 : u32)
{
    var wi_0 : u32 = ((*pos_0) >> (u32(5)));
    var bo_0 : u32 = ((*pos_0) & (u32(31)));
    var v_0 : u32 = (val_1 & ((((u32(1) << (nbits_0))) - u32(1))));
    or_word_0(&((*w_1)), wi_0, (v_0 << (bo_0)));
    if((bo_0 + nbits_0) > u32(32))
    {
        or_word_0(&((*w_1)), wi_0 + u32(1), (v_0 >> ((u32(32) - bo_0))));
    }
    (*pos_0) = (*pos_0) + nbits_0;
    return;
}

fn put_bits_1( w_2 : ptr<function, vec4<u32>>,  pos_1 : ptr<function, u32>,  val_2 : u32,  nbits_1 : u32)
{
    var wi_1 : u32 = ((*pos_1) >> (u32(5)));
    var bo_1 : u32 = ((*pos_1) & (u32(31)));
    var v_1 : u32 = (val_2 & ((((u32(1) << (nbits_1))) - u32(1))));
    or_word_0(&((*w_2)), wi_1, (v_1 << (bo_1)));
    if((bo_1 + nbits_1) > u32(32))
    {
        or_word_0(&((*w_2)), wi_1 + u32(1), (v_1 >> ((u32(32) - bo_1))));
    }
    (*pos_1) = (*pos_1) + nbits_1;
    return;
}

struct Bc7Cand_0
{
     bits_0 : vec4<u32>,
     err_0 : f32,
};

fn encode_bc7_mode6_0( px_0 : array<vec4<f32>, i32(16)>,  chW_0 : vec4<f32>) -> Bc7Cand_0
{
    var acc_0 : vec4<f32>;
    var qLo_0 : u32;
    const _S16 : vec4<f32> = vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f);
    const _S17 : vec4<f32> = vec4<f32>(255.0f, 255.0f, 255.0f, 255.0f);
    var cMin_0 : vec4<f32> = _S17;
    var cMax_0 : vec4<f32> = _S16;
    var i_0 : u32 = u32(0);
    var mu_0 : vec4<f32> = _S16;
    for(;;)
    {
        if(i_0 < u32(16))
        {
        }
        else
        {
            break;
        }
        var mu_1 : vec4<f32> = mu_0 + px_0[i_0];
        var _S18 : vec4<f32> = min(cMin_0, px_0[i_0]);
        var _S19 : vec4<f32> = max(cMax_0, px_0[i_0]);
        var _S20 : u32 = i_0 + u32(1);
        cMin_0 = _S18;
        cMax_0 = _S19;
        i_0 = _S20;
        mu_0 = mu_1;
    }
    var mu_2 : vec4<f32> = mu_0 * vec4<f32>(0.0625f);
    var dir_0 : vec4<f32> = (cMax_0 - cMin_0) * chW_0;
    var dir_1 : vec4<f32>;
    if((dot(dir_0, dir_0)) < 9.99999997475242708e-07f)
    {
        dir_1 = vec4<f32>(1.0f, 1.0f, 1.0f, 1.0f);
    }
    else
    {
        dir_1 = dir_0;
    }
    dir_1 = normalize(dir_1);
    var it_0 : u32 = u32(0);
    for(;;)
    {
        if(it_0 < u32(3))
        {
        }
        else
        {
            break;
        }
        i_0 = u32(0);
        acc_0 = _S16;
        for(;;)
        {
            if(i_0 < u32(16))
            {
            }
            else
            {
                break;
            }
            var d_0 : vec4<f32> = (px_0[i_0] - mu_2) * chW_0;
            var acc_1 : vec4<f32> = acc_0 + d_0 * vec4<f32>(dot(d_0, dir_1));
            i_0 = i_0 + u32(1);
            acc_0 = acc_1;
        }
        var l2_0 : f32 = dot(acc_0, acc_0);
        if(l2_0 > 9.99999997475242708e-07f)
        {
            dir_1 = acc_0 * vec4<f32>(rsqrt_0(l2_0));
        }
        it_0 = it_0 + u32(1);
    }
    var tMin_0 : f32 = 1.0e+09f;
    var tMax_0 : f32 = -1.0e+09f;
    i_0 = u32(0);
    for(;;)
    {
        if(i_0 < u32(16))
        {
        }
        else
        {
            break;
        }
        var t_0 : f32 = dot((px_0[i_0] - mu_2) * chW_0, dir_1);
        var _S21 : f32 = min(tMin_0, t_0);
        var _S22 : f32 = max(tMax_0, t_0);
        var _S23 : u32 = i_0 + u32(1);
        tMin_0 = _S21;
        tMax_0 = _S22;
        i_0 = _S23;
    }
    var invW_0 : vec4<f32> = vec4<f32>(1.0f, 1.0f, 1.0f, 1.0f) / max(chW_0, vec4<f32>(0.00009999999747379f, 0.00009999999747379f, 0.00009999999747379f, 0.00009999999747379f));
    var ep0_0 : vec4<f32> = clamp(mu_2 + dir_1 * vec4<f32>(tMin_0) * invW_0, _S16, _S17);
    var ep1_0 : vec4<f32> = clamp(mu_2 + dir_1 * vec4<f32>(tMax_0) * invW_0, _S16, _S17);
    var dSpan_0 : vec4<f32> = (ep1_0 - ep0_0) * chW_0;
    var dLen2_0 : f32 = dot(dSpan_0, dSpan_0);
    var ep0_1 : vec4<f32>;
    var ep1_1 : vec4<f32>;
    var bestErr_0 : f32;
    var totErr_0 : f32;
    var u_0 : f32;
    if(dLen2_0 > 0.00009999999747379f)
    {
        i_0 = u32(0);
        bestErr_0 = 0.0f;
        totErr_0 = 0.0f;
        u_0 = 0.0f;
        acc_0 = _S16;
        var b1_0 : vec4<f32> = _S16;
        for(;;)
        {
            if(i_0 < u32(16))
            {
            }
            else
            {
                break;
            }
            var w_3 : f32 = W4_F_0[u32(round(clamp(dot((px_0[i_0] - ep0_0) * chW_0, dSpan_0) / dLen2_0, 0.0f, 1.0f) * 15.0f))] * 0.015625f;
            var omw_0 : f32 = 1.0f - w_3;
            var a00_1 : f32 = bestErr_0 + omw_0 * omw_0;
            var a01_1 : f32 = totErr_0 + omw_0 * w_3;
            var a11_1 : f32 = u_0 + w_3 * w_3;
            var b0_0 : vec4<f32> = acc_0 + vec4<f32>(omw_0) * px_0[i_0];
            var b1_1 : vec4<f32> = b1_0 + vec4<f32>(w_3) * px_0[i_0];
            i_0 = i_0 + u32(1);
            bestErr_0 = a00_1;
            totErr_0 = a01_1;
            u_0 = a11_1;
            acc_0 = b0_0;
            b1_0 = b1_1;
        }
        var det_0 : f32 = bestErr_0 * u_0 - totErr_0 * totErr_0;
        if(det_0 > 0.00009999999747379f)
        {
            var _S24 : vec4<f32> = vec4<f32>((1.0f / det_0));
            var _S25 : vec4<f32> = clamp((vec4<f32>(bestErr_0) * b1_0 - vec4<f32>(totErr_0) * acc_0) * _S24, _S16, _S17);
            ep0_1 = clamp((vec4<f32>(u_0) * acc_0 - vec4<f32>(totErr_0) * b1_0) * _S24, _S16, _S17);
            ep1_1 = _S25;
        }
        else
        {
            ep0_1 = ep0_0;
            ep1_1 = ep1_0;
        }
    }
    else
    {
        ep0_1 = ep0_0;
        ep1_1 = ep1_0;
    }
    const _S26 : vec4<u32> = vec4<u32>(u32(0), u32(0), u32(0), u32(0));
    var bestIdx_0 : array<u32, i32(16)>;
    i_0 = u32(0);
    for(;;)
    {
        if(i_0 < u32(16))
        {
        }
        else
        {
            break;
        }
        bestIdx_0[i_0] = u32(0);
        i_0 = i_0 + u32(1);
    }
    bestErr_0 = 1.00000001504746622e+30f;
    var bestE0_0 : vec4<u32> = _S26;
    var bestE1_0 : vec4<u32> = _S26;
    var bestP0_0 : u32 = u32(0);
    var bestP1_0 : u32 = u32(0);
    var pBits_0 : u32 = u32(0);
    for(;;)
    {
        if(pBits_0 < u32(4))
        {
        }
        else
        {
            break;
        }
        var p0_0 : u32 = (pBits_0 & (u32(1)));
        var p1_0 : u32 = (((pBits_0 >> (u32(1)))) & (u32(1)));
        var _S27 : vec4<f32> = vec4<f32>(0.5f);
        const _S28 : vec4<f32> = vec4<f32>(127.0f, 127.0f, 127.0f, 127.0f);
        var _S29 : vec4<u32> = vec4<u32>(clamp(floor((ep0_1 - vec4<f32>(f32(p0_0))) * _S27 + _S27), _S16, _S28));
        var _S30 : vec4<u32> = vec4<u32>(clamp(floor((ep1_1 - vec4<f32>(f32(p1_0))) * _S27 + _S27), _S16, _S28));
        var _S31 : vec4<u32> = vec4<u32>(u32(1));
        var _S32 : vec4<f32> = vec4<f32>((((_S29 << (_S31))) | (vec4<u32>(p0_0))));
        var _S33 : vec4<f32> = vec4<f32>((((_S30 << (_S31))) | (vec4<u32>(p1_0))));
        var span_0 : vec4<f32> = (_S33 - _S32) * chW_0;
        var _S34 : f32 = dot(span_0, span_0);
        var curIdx_0 : array<u32, i32(16)>;
        i_0 = u32(0);
        totErr_0 = 0.0f;
        for(;;)
        {
            if(i_0 < u32(16))
            {
            }
            else
            {
                break;
            }
            if(_S34 > 0.00009999999747379f)
            {
                u_0 = clamp(dot((px_0[i_0] - _S32) * chW_0, span_0) / _S34, 0.0f, 1.0f);
            }
            else
            {
                u_0 = 0.0f;
            }
            var _S35 : u32 = min(u32(floor(u_0 * 15.0f + 0.5f)), u32(15));
            if(_S35 > u32(0))
            {
                qLo_0 = _S35 - u32(1);
            }
            else
            {
                qLo_0 = u32(0);
            }
            if(_S35 < u32(15))
            {
                it_0 = _S35 + u32(1);
            }
            else
            {
                it_0 = u32(15);
            }
            var eBest_0 : f32 = 1.00000001504746622e+30f;
            var qBest_0 : u32 = _S35;
            var qc_0 : u32 = qLo_0;
            for(;;)
            {
                if(qc_0 <= it_0)
                {
                }
                else
                {
                    break;
                }
                var diff_0 : vec4<f32> = (px_0[i_0] - floor((vec4<f32>((64.0f - W4_F_0[qc_0])) * _S32 + vec4<f32>(W4_F_0[qc_0]) * _S33 + vec4<f32>(32.0f)) * vec4<f32>(0.015625f))) * chW_0;
                var err_1 : f32 = dot(diff_0, diff_0);
                if(err_1 < eBest_0)
                {
                    eBest_0 = err_1;
                    qBest_0 = qc_0;
                }
                qc_0 = qc_0 + u32(1);
            }
            curIdx_0[i_0] = qBest_0;
            var totErr_1 : f32 = totErr_0 + eBest_0;
            i_0 = i_0 + u32(1);
            totErr_0 = totErr_1;
        }
        if(totErr_0 < bestErr_0)
        {
            qLo_0 = u32(0);
            for(;;)
            {
                if(qLo_0 < u32(16))
                {
                }
                else
                {
                    break;
                }
                bestIdx_0[qLo_0] = curIdx_0[qLo_0];
                qLo_0 = qLo_0 + u32(1);
            }
            bestErr_0 = totErr_0;
            bestE0_0 = _S29;
            bestE1_0 = _S30;
            bestP0_0 = p0_0;
            bestP1_0 = p1_0;
        }
        pBits_0 = pBits_0 + u32(1);
    }
    if((bestIdx_0[i32(0)]) >= u32(8))
    {
        i_0 = u32(0);
        for(;;)
        {
            if(i_0 < u32(16))
            {
            }
            else
            {
                break;
            }
            bestIdx_0[i_0] = u32(15) - bestIdx_0[i_0];
            i_0 = i_0 + u32(1);
        }
        var _S36 : vec4<u32> = bestE0_0;
        var _S37 : u32 = bestP0_0;
        bestE0_0 = bestE1_0;
        bestE1_0 = _S36;
        bestP0_0 = bestP1_0;
        bestP1_0 = _S37;
    }
    var outBits_0 : vec4<u32> = _S26;
    var pos_2 : u32 = u32(0);
    put_bits_0(&(outBits_0), &(pos_2), u32(64), u32(7));
    put_bits_0(&(outBits_0), &(pos_2), bestE0_0.x, u32(7));
    put_bits_0(&(outBits_0), &(pos_2), bestE1_0.x, u32(7));
    put_bits_0(&(outBits_0), &(pos_2), bestE0_0.y, u32(7));
    put_bits_0(&(outBits_0), &(pos_2), bestE1_0.y, u32(7));
    put_bits_0(&(outBits_0), &(pos_2), bestE0_0.z, u32(7));
    put_bits_0(&(outBits_0), &(pos_2), bestE1_0.z, u32(7));
    put_bits_0(&(outBits_0), &(pos_2), bestE0_0.w, u32(7));
    put_bits_0(&(outBits_0), &(pos_2), bestE1_0.w, u32(7));
    put_bits_0(&(outBits_0), &(pos_2), bestP0_0, u32(1));
    put_bits_0(&(outBits_0), &(pos_2), bestP1_0, u32(1));
    put_bits_0(&(outBits_0), &(pos_2), bestIdx_0[i32(0)], u32(3));
    i_0 = u32(1);
    for(;;)
    {
        if(i_0 < u32(16))
        {
        }
        else
        {
            break;
        }
        put_bits_0(&(outBits_0), &(pos_2), bestIdx_0[i_0], u32(4));
        i_0 = i_0 + u32(1);
    }
    var res_0 : Bc7Cand_0;
    res_0.bits_0 = outBits_0;
    res_0.err_0 = bestErr_0;
    return res_0;
}

fn encode_bc4_channel_0( vals_0 : array<f32, i32(16)>) -> vec2<u32>
{
    var vMin_0 : f32 = 255.0f;
    var vMax_0 : f32 = 0.0f;
    var i_1 : u32 = u32(0);
    for(;;)
    {
        if(i_1 < u32(16))
        {
        }
        else
        {
            break;
        }
        var _S38 : f32 = min(vMin_0, vals_0[i_1]);
        var _S39 : f32 = max(vMax_0, vals_0[i_1]);
        var _S40 : u32 = i_1 + u32(1);
        vMin_0 = _S38;
        vMax_0 = _S39;
        i_1 = _S40;
    }
    var e0_0 : u32 = u32(clamp(round(vMax_0), 0.0f, 255.0f));
    var e1_0 : u32 = u32(clamp(round(vMin_0), 0.0f, 255.0f));
    if(e0_0 == e1_0)
    {
        return vec2<u32>((e0_0 | (((e1_0 << (u32(8)))))), u32(0));
    }
    var f0_0 : f32 = f32(e0_0);
    var f1_0 : f32 = f32(e1_0);
    var _S41 : array<f32, i32(8)> = array<f32, i32(8)>( f0_0, f1_0, floor((6.0f * f0_0 + f1_0 + 3.5f) / 7.0f), floor((5.0f * f0_0 + 2.0f * f1_0 + 3.5f) / 7.0f), floor((4.0f * f0_0 + 3.0f * f1_0 + 3.5f) / 7.0f), floor((3.0f * f0_0 + 4.0f * f1_0 + 3.5f) / 7.0f), floor((2.0f * f0_0 + 5.0f * f1_0 + 3.5f) / 7.0f), floor((f0_0 + 6.0f * f1_0 + 3.5f) / 7.0f) );
    var bits_1 : vec4<u32> = vec4<u32>(u32(0), u32(0), u32(0), u32(0));
    var pos_3 : u32 = u32(0);
    put_bits_0(&(bits_1), &(pos_3), e0_0, u32(8));
    put_bits_0(&(bits_1), &(pos_3), e1_0, u32(8));
    i_1 = u32(0);
    for(;;)
    {
        if(i_1 < u32(16))
        {
        }
        else
        {
            break;
        }
        var bestE_0 : f32 = 1.00000001504746622e+30f;
        var bestK_0 : u32 = u32(0);
        var k_0 : u32 = u32(0);
        for(;;)
        {
            if(k_0 < u32(8))
            {
            }
            else
            {
                break;
            }
            var d_1 : f32 = vals_0[i_1] - _S41[k_0];
            var e_0 : f32 = d_1 * d_1;
            if(e_0 < bestE_0)
            {
                bestE_0 = e_0;
                bestK_0 = k_0;
            }
            k_0 = k_0 + u32(1);
        }
        put_bits_0(&(bits_1), &(pos_3), bestK_0, u32(3));
        i_1 = i_1 + u32(1);
    }
    return vec2<u32>(bits_1.x, bits_1.y);
}

fn encode_bc7_mode5_0( px_1 : array<vec4<f32>, i32(16)>,  rot_0 : u32,  chW_1 : vec4<f32>) -> Bc7Cand_0
{
    var acc_2 : vec3<f32>;
    var bestC_0 : u32;
    var qc_1 : u32;
    var rgb_0 : array<vec3<f32>, i32(16)>;
    var alp_0 : array<f32, i32(16)>;
    var i_2 : u32;
    var wRgb_0 : vec3<f32>;
    var wAlp_0 : f32;
    if(rot_0 == u32(1))
    {
        var _S42 : vec3<f32> = vec3<f32>(chW_1.w, chW_1.y, chW_1.z);
        var _S43 : f32 = chW_1.x;
        i_2 = u32(0);
        for(;;)
        {
            if(i_2 < u32(16))
            {
            }
            else
            {
                break;
            }
            rgb_0[i_2] = vec3<f32>(px_1[i_2].w, px_1[i_2].y, px_1[i_2].z);
            alp_0[i_2] = px_1[i_2].x;
            i_2 = i_2 + u32(1);
        }
        wRgb_0 = _S42;
        wAlp_0 = _S43;
    }
    else
    {
        if(rot_0 == u32(2))
        {
            var _S44 : vec3<f32> = vec3<f32>(chW_1.x, chW_1.w, chW_1.z);
            var _S45 : f32 = chW_1.y;
            i_2 = u32(0);
            for(;;)
            {
                if(i_2 < u32(16))
                {
                }
                else
                {
                    break;
                }
                rgb_0[i_2] = vec3<f32>(px_1[i_2].x, px_1[i_2].w, px_1[i_2].z);
                alp_0[i_2] = px_1[i_2].y;
                i_2 = i_2 + u32(1);
            }
            wRgb_0 = _S44;
            wAlp_0 = _S45;
        }
        else
        {
            var _S46 : vec3<f32> = vec3<f32>(chW_1.x, chW_1.y, chW_1.z);
            var _S47 : f32 = chW_1.w;
            i_2 = u32(0);
            for(;;)
            {
                if(i_2 < u32(16))
                {
                }
                else
                {
                    break;
                }
                rgb_0[i_2] = px_1[i_2].xyz;
                alp_0[i_2] = px_1[i_2].w;
                i_2 = i_2 + u32(1);
            }
            wRgb_0 = _S46;
            wAlp_0 = _S47;
        }
    }
    const _S48 : vec3<f32> = vec3<f32>(0.0f, 0.0f, 0.0f);
    const _S49 : vec3<f32> = vec3<f32>(255.0f, 255.0f, 255.0f);
    var cMin_1 : vec3<f32> = _S49;
    var cMax_1 : vec3<f32> = _S48;
    var aMin_0 : f32 = 255.0f;
    var aMax_0 : f32 = 0.0f;
    i_2 = u32(0);
    var mu_3 : vec3<f32> = _S48;
    for(;;)
    {
        if(i_2 < u32(16))
        {
        }
        else
        {
            break;
        }
        var mu_4 : vec3<f32> = mu_3 + rgb_0[i_2];
        var _S50 : vec3<f32> = min(cMin_1, rgb_0[i_2]);
        var _S51 : vec3<f32> = max(cMax_1, rgb_0[i_2]);
        var _S52 : f32 = min(aMin_0, alp_0[i_2]);
        var _S53 : f32 = max(aMax_0, alp_0[i_2]);
        var _S54 : u32 = i_2 + u32(1);
        cMin_1 = _S50;
        cMax_1 = _S51;
        aMin_0 = _S52;
        aMax_0 = _S53;
        i_2 = _S54;
        mu_3 = mu_4;
    }
    var mu_5 : vec3<f32> = mu_3 * vec3<f32>(0.0625f);
    var dir_2 : vec3<f32> = (cMax_1 - cMin_1) * wRgb_0;
    var dir_3 : vec3<f32>;
    if((dot(dir_2, dir_2)) < 9.99999997475242708e-07f)
    {
        dir_3 = vec3<f32>(1.0f, 1.0f, 1.0f);
    }
    else
    {
        dir_3 = dir_2;
    }
    dir_3 = normalize(dir_3);
    var it_1 : u32 = u32(0);
    for(;;)
    {
        if(it_1 < u32(3))
        {
        }
        else
        {
            break;
        }
        i_2 = u32(0);
        acc_2 = _S48;
        for(;;)
        {
            if(i_2 < u32(16))
            {
            }
            else
            {
                break;
            }
            var d_2 : vec3<f32> = (rgb_0[i_2] - mu_5) * wRgb_0;
            var acc_3 : vec3<f32> = acc_2 + d_2 * vec3<f32>(dot(d_2, dir_3));
            i_2 = i_2 + u32(1);
            acc_2 = acc_3;
        }
        var l2_1 : f32 = dot(acc_2, acc_2);
        if(l2_1 > 9.99999997475242708e-07f)
        {
            dir_3 = acc_2 * vec3<f32>(rsqrt_0(l2_1));
        }
        it_1 = it_1 + u32(1);
    }
    var tMin_1 : f32 = 1.0e+09f;
    var tMax_1 : f32 = -1.0e+09f;
    i_2 = u32(0);
    for(;;)
    {
        if(i_2 < u32(16))
        {
        }
        else
        {
            break;
        }
        var t_1 : f32 = dot((rgb_0[i_2] - mu_5) * wRgb_0, dir_3);
        var _S55 : f32 = min(tMin_1, t_1);
        var _S56 : f32 = max(tMax_1, t_1);
        var _S57 : u32 = i_2 + u32(1);
        tMin_1 = _S55;
        tMax_1 = _S56;
        i_2 = _S57;
    }
    var invW_1 : vec3<f32> = vec3<f32>(1.0f, 1.0f, 1.0f) / max(wRgb_0, vec3<f32>(0.00009999999747379f, 0.00009999999747379f, 0.00009999999747379f));
    var ep0_2 : vec3<f32> = clamp(mu_5 + dir_3 * vec3<f32>(tMin_1) * invW_1, _S48, _S49);
    var ep1_2 : vec3<f32> = clamp(mu_5 + dir_3 * vec3<f32>(tMax_1) * invW_1, _S48, _S49);
    var dSpan_1 : vec3<f32> = (ep1_2 - ep0_2) * wRgb_0;
    var dLen2_1 : f32 = dot(dSpan_1, dSpan_1);
    var ep0_3 : vec3<f32>;
    var ep1_3 : vec3<f32>;
    var totErr_2 : f32;
    var eBestC_0 : f32;
    var eBestA_0 : f32;
    if(dLen2_1 > 0.00009999999747379f)
    {
        i_2 = u32(0);
        totErr_2 = 0.0f;
        eBestC_0 = 0.0f;
        eBestA_0 = 0.0f;
        acc_2 = _S48;
        var b1_2 : vec3<f32> = _S48;
        for(;;)
        {
            if(i_2 < u32(16))
            {
            }
            else
            {
                break;
            }
            var w_4 : f32 = W2_F_0[u32(round(clamp(dot((rgb_0[i_2] - ep0_2) * wRgb_0, dSpan_1) / dLen2_1, 0.0f, 1.0f) * 3.0f))] * 0.015625f;
            var omw_1 : f32 = 1.0f - w_4;
            var a00_2 : f32 = totErr_2 + omw_1 * omw_1;
            var a01_2 : f32 = eBestC_0 + omw_1 * w_4;
            var a11_2 : f32 = eBestA_0 + w_4 * w_4;
            var b0_1 : vec3<f32> = acc_2 + vec3<f32>(omw_1) * rgb_0[i_2];
            var b1_3 : vec3<f32> = b1_2 + vec3<f32>(w_4) * rgb_0[i_2];
            i_2 = i_2 + u32(1);
            totErr_2 = a00_2;
            eBestC_0 = a01_2;
            eBestA_0 = a11_2;
            acc_2 = b0_1;
            b1_2 = b1_3;
        }
        var det_1 : f32 = totErr_2 * eBestA_0 - eBestC_0 * eBestC_0;
        if(det_1 > 0.00009999999747379f)
        {
            var _S58 : vec3<f32> = vec3<f32>((1.0f / det_1));
            var _S59 : vec3<f32> = clamp((vec3<f32>(totErr_2) * b1_2 - vec3<f32>(eBestC_0) * acc_2) * _S58, _S48, _S49);
            ep0_3 = clamp((vec3<f32>(eBestA_0) * acc_2 - vec3<f32>(eBestC_0) * b1_2) * _S58, _S48, _S49);
            ep1_3 = _S59;
        }
        else
        {
            ep0_3 = ep0_2;
            ep1_3 = ep1_2;
        }
    }
    else
    {
        ep0_3 = ep0_2;
        ep1_3 = ep1_2;
    }
    var aSpan_0 : f32 = aMax_0 - aMin_0;
    var ea0_0 : f32;
    var ea1_0 : f32;
    if(aSpan_0 > 0.00100000004749745f)
    {
        var _S60 : f32 = 1.0f / aSpan_0;
        i_2 = u32(0);
        totErr_2 = 0.0f;
        eBestC_0 = 0.0f;
        eBestA_0 = 0.0f;
        var b0_2 : f32 = 0.0f;
        var b1_4 : f32 = 0.0f;
        for(;;)
        {
            if(i_2 < u32(16))
            {
            }
            else
            {
                break;
            }
            var w_5 : f32 = W2_F_0[u32(round(clamp((alp_0[i_2] - aMin_0) * _S60, 0.0f, 1.0f) * 3.0f))] * 0.015625f;
            var omw_2 : f32 = 1.0f - w_5;
            var a00_3 : f32 = totErr_2 + omw_2 * omw_2;
            var a01_3 : f32 = eBestC_0 + omw_2 * w_5;
            var a11_3 : f32 = eBestA_0 + w_5 * w_5;
            var b0_3 : f32 = b0_2 + omw_2 * alp_0[i_2];
            var b1_5 : f32 = b1_4 + w_5 * alp_0[i_2];
            i_2 = i_2 + u32(1);
            totErr_2 = a00_3;
            eBestC_0 = a01_3;
            eBestA_0 = a11_3;
            b0_2 = b0_3;
            b1_4 = b1_5;
        }
        var det_2 : f32 = totErr_2 * eBestA_0 - eBestC_0 * eBestC_0;
        if(det_2 > 0.00009999999747379f)
        {
            var invD_0 : f32 = 1.0f / det_2;
            var _S61 : f32 = clamp((totErr_2 * b1_4 - eBestC_0 * b0_2) * invD_0, 0.0f, 255.0f);
            ea0_0 = clamp((eBestA_0 * b0_2 - eBestC_0 * b1_4) * invD_0, 0.0f, 255.0f);
            ea1_0 = _S61;
        }
        else
        {
            ea0_0 = aMin_0;
            ea1_0 = aMax_0;
        }
    }
    else
    {
        ea0_0 = aMin_0;
        ea1_0 = aMax_0;
    }
    var _S62 : vec3<f32> = vec3<f32>(0.49803921580314636f);
    var _S63 : vec3<f32> = vec3<f32>(0.5f);
    const _S64 : vec3<f32> = vec3<f32>(127.0f, 127.0f, 127.0f);
    var _S65 : vec3<u32> = vec3<u32>(clamp(floor(ep0_3 * _S62 + _S63), _S48, _S64));
    var _S66 : vec3<u32> = vec3<u32>(clamp(floor(ep1_3 * _S62 + _S63), _S48, _S64));
    var _S67 : vec3<u32> = vec3<u32>(u32(1));
    var _S68 : vec3<u32> = vec3<u32>(u32(6));
    var _S69 : vec3<f32> = vec3<f32>((((_S65 << (_S67))) | (((_S65 >> (_S68))))));
    var _S70 : vec3<f32> = vec3<f32>((((_S66 << (_S67))) | (((_S66 >> (_S68))))));
    var qa0_0 : u32 = u32(clamp(round(ea0_0), 0.0f, 255.0f));
    var qa1_0 : u32 = u32(clamp(round(ea1_0), 0.0f, 255.0f));
    var _S71 : f32 = f32(qa0_0);
    var _S72 : f32 = f32(qa1_0);
    var idxC_0 : array<u32, i32(16)>;
    var idxA_0 : array<u32, i32(16)>;
    i_2 = u32(0);
    totErr_2 = 0.0f;
    for(;;)
    {
        if(i_2 < u32(16))
        {
        }
        else
        {
            break;
        }
        eBestC_0 = 1.00000001504746622e+30f;
        bestC_0 = u32(0);
        qc_1 = u32(0);
        for(;;)
        {
            if(qc_1 < u32(4))
            {
            }
            else
            {
                break;
            }
            var diff_1 : vec3<f32> = (rgb_0[i_2] - floor((vec3<f32>((64.0f - W2_F_0[qc_1])) * _S69 + vec3<f32>(W2_F_0[qc_1]) * _S70 + vec3<f32>(32.0f)) * vec3<f32>(0.015625f))) * wRgb_0;
            var err_2 : f32 = dot(diff_1, diff_1);
            if(err_2 < eBestC_0)
            {
                eBestC_0 = err_2;
                bestC_0 = qc_1;
            }
            qc_1 = qc_1 + u32(1);
        }
        idxC_0[i_2] = bestC_0;
        var totErr_3 : f32 = totErr_2 + eBestC_0;
        eBestA_0 = 1.00000001504746622e+30f;
        var bestA_0 : u32 = u32(0);
        var qa_0 : u32 = u32(0);
        for(;;)
        {
            if(qa_0 < u32(4))
            {
            }
            else
            {
                break;
            }
            var diff_2 : f32 = (alp_0[i_2] - floor(((64.0f - W2_F_0[qa_0]) * _S71 + W2_F_0[qa_0] * _S72 + 32.0f) * 0.015625f)) * wAlp_0;
            var err_3 : f32 = diff_2 * diff_2;
            if(err_3 < eBestA_0)
            {
                eBestA_0 = err_3;
                bestA_0 = qa_0;
            }
            qa_0 = qa_0 + u32(1);
        }
        idxA_0[i_2] = bestA_0;
        var totErr_4 : f32 = totErr_3 + eBestA_0;
        i_2 = i_2 + u32(1);
        totErr_2 = totErr_4;
    }
    var q0_0 : vec3<u32>;
    var q1_0 : vec3<u32>;
    if((idxC_0[i32(0)]) >= u32(2))
    {
        i_2 = u32(0);
        for(;;)
        {
            if(i_2 < u32(16))
            {
            }
            else
            {
                break;
            }
            idxC_0[i_2] = u32(3) - idxC_0[i_2];
            i_2 = i_2 + u32(1);
        }
        q0_0 = _S66;
        q1_0 = _S65;
    }
    else
    {
        q0_0 = _S65;
        q1_0 = _S66;
    }
    if((idxA_0[i32(0)]) >= u32(2))
    {
        i_2 = u32(0);
        for(;;)
        {
            if(i_2 < u32(16))
            {
            }
            else
            {
                break;
            }
            idxA_0[i_2] = u32(3) - idxA_0[i_2];
            i_2 = i_2 + u32(1);
        }
        bestC_0 = qa1_0;
        qc_1 = qa0_0;
    }
    else
    {
        bestC_0 = qa0_0;
        qc_1 = qa1_0;
    }
    var outBits_1 : vec4<u32> = vec4<u32>(u32(0), u32(0), u32(0), u32(0));
    var pos_4 : u32 = u32(0);
    put_bits_1(&(outBits_1), &(pos_4), u32(32), u32(6));
    put_bits_1(&(outBits_1), &(pos_4), rot_0, u32(2));
    put_bits_1(&(outBits_1), &(pos_4), q0_0.x, u32(7));
    put_bits_1(&(outBits_1), &(pos_4), q1_0.x, u32(7));
    put_bits_1(&(outBits_1), &(pos_4), q0_0.y, u32(7));
    put_bits_1(&(outBits_1), &(pos_4), q1_0.y, u32(7));
    put_bits_1(&(outBits_1), &(pos_4), q0_0.z, u32(7));
    put_bits_1(&(outBits_1), &(pos_4), q1_0.z, u32(7));
    put_bits_1(&(outBits_1), &(pos_4), bestC_0, u32(8));
    put_bits_1(&(outBits_1), &(pos_4), qc_1, u32(8));
    put_bits_1(&(outBits_1), &(pos_4), idxC_0[i32(0)], u32(1));
    i_2 = u32(1);
    for(;;)
    {
        if(i_2 < u32(16))
        {
        }
        else
        {
            break;
        }
        put_bits_1(&(outBits_1), &(pos_4), idxC_0[i_2], u32(2));
        i_2 = i_2 + u32(1);
    }
    put_bits_1(&(outBits_1), &(pos_4), idxA_0[i32(0)], u32(1));
    i_2 = u32(1);
    for(;;)
    {
        if(i_2 < u32(16))
        {
        }
        else
        {
            break;
        }
        put_bits_1(&(outBits_1), &(pos_4), idxA_0[i_2], u32(2));
        i_2 = i_2 + u32(1);
    }
    var res_1 : Bc7Cand_0;
    res_1.bits_0 = outBits_1;
    res_1.err_0 = totErr_2;
    return res_1;
}

fn encode_bc7_mode4_0( px_2 : array<vec4<f32>, i32(16)>,  rot_1 : u32,  idxMode_0 : u32,  chW_2 : vec4<f32>) -> Bc7Cand_0
{
    var acc_4 : vec3<f32>;
    var bestC_1 : u32;
    var qc_2 : u32;
    var rgb_1 : array<vec3<f32>, i32(16)>;
    var alp_1 : array<f32, i32(16)>;
    var i_3 : u32;
    var wRgb_1 : vec3<f32>;
    var wAlp_1 : f32;
    if(rot_1 == u32(1))
    {
        var _S73 : vec3<f32> = vec3<f32>(chW_2.w, chW_2.y, chW_2.z);
        var _S74 : f32 = chW_2.x;
        i_3 = u32(0);
        for(;;)
        {
            if(i_3 < u32(16))
            {
            }
            else
            {
                break;
            }
            rgb_1[i_3] = vec3<f32>(px_2[i_3].w, px_2[i_3].y, px_2[i_3].z);
            alp_1[i_3] = px_2[i_3].x;
            i_3 = i_3 + u32(1);
        }
        wRgb_1 = _S73;
        wAlp_1 = _S74;
    }
    else
    {
        if(rot_1 == u32(2))
        {
            var _S75 : vec3<f32> = vec3<f32>(chW_2.x, chW_2.w, chW_2.z);
            var _S76 : f32 = chW_2.y;
            i_3 = u32(0);
            for(;;)
            {
                if(i_3 < u32(16))
                {
                }
                else
                {
                    break;
                }
                rgb_1[i_3] = vec3<f32>(px_2[i_3].x, px_2[i_3].w, px_2[i_3].z);
                alp_1[i_3] = px_2[i_3].y;
                i_3 = i_3 + u32(1);
            }
            wRgb_1 = _S75;
            wAlp_1 = _S76;
        }
        else
        {
            var _S77 : vec3<f32> = vec3<f32>(chW_2.x, chW_2.y, chW_2.z);
            var _S78 : f32 = chW_2.w;
            i_3 = u32(0);
            for(;;)
            {
                if(i_3 < u32(16))
                {
                }
                else
                {
                    break;
                }
                rgb_1[i_3] = px_2[i_3].xyz;
                alp_1[i_3] = px_2[i_3].w;
                i_3 = i_3 + u32(1);
            }
            wRgb_1 = _S77;
            wAlp_1 = _S78;
        }
    }
    const _S79 : vec3<f32> = vec3<f32>(0.0f, 0.0f, 0.0f);
    const _S80 : vec3<f32> = vec3<f32>(255.0f, 255.0f, 255.0f);
    var cMin_2 : vec3<f32> = _S80;
    var cMax_2 : vec3<f32> = _S79;
    var aMin_1 : f32 = 255.0f;
    var aMax_1 : f32 = 0.0f;
    i_3 = u32(0);
    var mu_6 : vec3<f32> = _S79;
    for(;;)
    {
        if(i_3 < u32(16))
        {
        }
        else
        {
            break;
        }
        var mu_7 : vec3<f32> = mu_6 + rgb_1[i_3];
        var _S81 : vec3<f32> = min(cMin_2, rgb_1[i_3]);
        var _S82 : vec3<f32> = max(cMax_2, rgb_1[i_3]);
        var _S83 : f32 = min(aMin_1, alp_1[i_3]);
        var _S84 : f32 = max(aMax_1, alp_1[i_3]);
        var _S85 : u32 = i_3 + u32(1);
        cMin_2 = _S81;
        cMax_2 = _S82;
        aMin_1 = _S83;
        aMax_1 = _S84;
        i_3 = _S85;
        mu_6 = mu_7;
    }
    var mu_8 : vec3<f32> = mu_6 * vec3<f32>(0.0625f);
    var dir_4 : vec3<f32> = (cMax_2 - cMin_2) * wRgb_1;
    var dir_5 : vec3<f32>;
    if((dot(dir_4, dir_4)) < 9.99999997475242708e-07f)
    {
        dir_5 = vec3<f32>(1.0f, 1.0f, 1.0f);
    }
    else
    {
        dir_5 = dir_4;
    }
    dir_5 = normalize(dir_5);
    var it_2 : u32 = u32(0);
    for(;;)
    {
        if(it_2 < u32(3))
        {
        }
        else
        {
            break;
        }
        i_3 = u32(0);
        acc_4 = _S79;
        for(;;)
        {
            if(i_3 < u32(16))
            {
            }
            else
            {
                break;
            }
            var d_3 : vec3<f32> = (rgb_1[i_3] - mu_8) * wRgb_1;
            var acc_5 : vec3<f32> = acc_4 + d_3 * vec3<f32>(dot(d_3, dir_5));
            i_3 = i_3 + u32(1);
            acc_4 = acc_5;
        }
        var l2_2 : f32 = dot(acc_4, acc_4);
        if(l2_2 > 9.99999997475242708e-07f)
        {
            dir_5 = acc_4 * vec3<f32>(rsqrt_0(l2_2));
        }
        it_2 = it_2 + u32(1);
    }
    var tMin_2 : f32 = 1.0e+09f;
    var tMax_2 : f32 = -1.0e+09f;
    i_3 = u32(0);
    for(;;)
    {
        if(i_3 < u32(16))
        {
        }
        else
        {
            break;
        }
        var t_2 : f32 = dot((rgb_1[i_3] - mu_8) * wRgb_1, dir_5);
        var _S86 : f32 = min(tMin_2, t_2);
        var _S87 : f32 = max(tMax_2, t_2);
        var _S88 : u32 = i_3 + u32(1);
        tMin_2 = _S86;
        tMax_2 = _S87;
        i_3 = _S88;
    }
    var invW_2 : vec3<f32> = vec3<f32>(1.0f, 1.0f, 1.0f) / max(wRgb_1, vec3<f32>(0.00009999999747379f, 0.00009999999747379f, 0.00009999999747379f));
    var ep0_4 : vec3<f32> = clamp(mu_8 + dir_5 * vec3<f32>(tMin_2) * invW_2, _S79, _S80);
    var ep1_4 : vec3<f32> = clamp(mu_8 + dir_5 * vec3<f32>(tMax_2) * invW_2, _S79, _S80);
    var rgb3Bit_0 : bool = idxMode_0 != u32(0);
    var nC_0 : u32;
    if(rgb3Bit_0)
    {
        nC_0 = u32(8);
    }
    else
    {
        nC_0 = u32(4);
    }
    var nA_0 : u32;
    if(rgb3Bit_0)
    {
        nA_0 = u32(4);
    }
    else
    {
        nA_0 = u32(8);
    }
    if(rgb3Bit_0)
    {
        tMin_2 = 7.0f;
    }
    else
    {
        tMin_2 = 3.0f;
    }
    if(rgb3Bit_0)
    {
        tMax_2 = 3.0f;
    }
    else
    {
        tMax_2 = 7.0f;
    }
    var dSpan_2 : vec3<f32> = (ep1_4 - ep0_4) * wRgb_1;
    var dLen2_2 : f32 = dot(dSpan_2, dSpan_2);
    var ep0_5 : vec3<f32>;
    var ep1_5 : vec3<f32>;
    var totErr_5 : f32;
    var eBestC_1 : f32;
    var eBestA_1 : f32;
    var w_6 : f32;
    if(dLen2_2 > 0.00009999999747379f)
    {
        i_3 = u32(0);
        totErr_5 = 0.0f;
        eBestC_1 = 0.0f;
        eBestA_1 = 0.0f;
        acc_4 = _S79;
        var b1_6 : vec3<f32> = _S79;
        for(;;)
        {
            if(i_3 < u32(16))
            {
            }
            else
            {
                break;
            }
            var q_0 : u32 = u32(round(clamp(dot((rgb_1[i_3] - ep0_4) * wRgb_1, dSpan_2) / dLen2_2, 0.0f, 1.0f) * tMin_2));
            if(rgb3Bit_0)
            {
                w_6 = W3_F_0[q_0];
            }
            else
            {
                w_6 = W2_F_0[q_0];
            }
            var w_7 : f32 = w_6 * 0.015625f;
            var omw_3 : f32 = 1.0f - w_7;
            var a00_4 : f32 = totErr_5 + omw_3 * omw_3;
            var a01_4 : f32 = eBestC_1 + omw_3 * w_7;
            var a11_4 : f32 = eBestA_1 + w_7 * w_7;
            var b0_4 : vec3<f32> = acc_4 + vec3<f32>(omw_3) * rgb_1[i_3];
            var b1_7 : vec3<f32> = b1_6 + vec3<f32>(w_7) * rgb_1[i_3];
            i_3 = i_3 + u32(1);
            totErr_5 = a00_4;
            eBestC_1 = a01_4;
            eBestA_1 = a11_4;
            acc_4 = b0_4;
            b1_6 = b1_7;
        }
        var det_3 : f32 = totErr_5 * eBestA_1 - eBestC_1 * eBestC_1;
        if(det_3 > 0.00009999999747379f)
        {
            var _S89 : vec3<f32> = vec3<f32>((1.0f / det_3));
            var _S90 : vec3<f32> = clamp((vec3<f32>(totErr_5) * b1_6 - vec3<f32>(eBestC_1) * acc_4) * _S89, _S79, _S80);
            ep0_5 = clamp((vec3<f32>(eBestA_1) * acc_4 - vec3<f32>(eBestC_1) * b1_6) * _S89, _S79, _S80);
            ep1_5 = _S90;
        }
        else
        {
            ep0_5 = ep0_4;
            ep1_5 = ep1_4;
        }
    }
    else
    {
        ep0_5 = ep0_4;
        ep1_5 = ep1_4;
    }
    var aSpan_1 : f32 = aMax_1 - aMin_1;
    var ea0_1 : f32;
    var ea1_1 : f32;
    if(aSpan_1 > 0.00100000004749745f)
    {
        var _S91 : f32 = 1.0f / aSpan_1;
        i_3 = u32(0);
        totErr_5 = 0.0f;
        eBestC_1 = 0.0f;
        eBestA_1 = 0.0f;
        w_6 = 0.0f;
        var b1_8 : f32 = 0.0f;
        for(;;)
        {
            if(i_3 < u32(16))
            {
            }
            else
            {
                break;
            }
            var q_1 : u32 = u32(round(clamp((alp_1[i_3] - aMin_1) * _S91, 0.0f, 1.0f) * tMax_2));
            if(rgb3Bit_0)
            {
                tMin_2 = W2_F_0[q_1];
            }
            else
            {
                tMin_2 = W3_F_0[q_1];
            }
            var w_8 : f32 = tMin_2 * 0.015625f;
            var omw_4 : f32 = 1.0f - w_8;
            var a00_5 : f32 = totErr_5 + omw_4 * omw_4;
            var a01_5 : f32 = eBestC_1 + omw_4 * w_8;
            var a11_5 : f32 = eBestA_1 + w_8 * w_8;
            var b0_5 : f32 = w_6 + omw_4 * alp_1[i_3];
            var b1_9 : f32 = b1_8 + w_8 * alp_1[i_3];
            i_3 = i_3 + u32(1);
            totErr_5 = a00_5;
            eBestC_1 = a01_5;
            eBestA_1 = a11_5;
            w_6 = b0_5;
            b1_8 = b1_9;
        }
        var det_4 : f32 = totErr_5 * eBestA_1 - eBestC_1 * eBestC_1;
        if(det_4 > 0.00009999999747379f)
        {
            var invD_1 : f32 = 1.0f / det_4;
            var _S92 : f32 = clamp((totErr_5 * b1_8 - eBestC_1 * w_6) * invD_1, 0.0f, 255.0f);
            ea0_1 = clamp((eBestA_1 * w_6 - eBestC_1 * b1_8) * invD_1, 0.0f, 255.0f);
            ea1_1 = _S92;
        }
        else
        {
            ea0_1 = aMin_1;
            ea1_1 = aMax_1;
        }
    }
    else
    {
        ea0_1 = aMin_1;
        ea1_1 = aMax_1;
    }
    var _S93 : vec3<f32> = vec3<f32>(0.12156862765550613f);
    var _S94 : vec3<f32> = vec3<f32>(0.5f);
    const _S95 : vec3<f32> = vec3<f32>(31.0f, 31.0f, 31.0f);
    var _S96 : vec3<u32> = vec3<u32>(clamp(floor(ep0_5 * _S93 + _S94), _S79, _S95));
    var _S97 : vec3<u32> = vec3<u32>(clamp(floor(ep1_5 * _S93 + _S94), _S79, _S95));
    var _S98 : vec3<u32> = vec3<u32>(u32(3));
    var _S99 : vec3<u32> = vec3<u32>(u32(2));
    var _S100 : vec3<f32> = vec3<f32>((((_S96 << (_S98))) | (((_S96 >> (_S99))))));
    var _S101 : vec3<f32> = vec3<f32>((((_S97 << (_S98))) | (((_S97 >> (_S99))))));
    var qa0_1 : u32 = u32(clamp(floor(ea0_1 * 0.24705882370471954f + 0.5f), 0.0f, 63.0f));
    var qa1_1 : u32 = u32(clamp(floor(ea1_1 * 0.24705882370471954f + 0.5f), 0.0f, 63.0f));
    var _S102 : f32 = f32((((qa0_1 << (u32(2)))) | (((qa0_1 >> (u32(4)))))));
    var _S103 : f32 = f32((((qa1_1 << (u32(2)))) | (((qa1_1 >> (u32(4)))))));
    var idxC_1 : array<u32, i32(16)>;
    var idxA_1 : array<u32, i32(16)>;
    i_3 = u32(0);
    totErr_5 = 0.0f;
    for(;;)
    {
        if(i_3 < u32(16))
        {
        }
        else
        {
            break;
        }
        eBestC_1 = 1.00000001504746622e+30f;
        bestC_1 = u32(0);
        qc_2 = u32(0);
        for(;;)
        {
            if(qc_2 < nC_0)
            {
            }
            else
            {
                break;
            }
            if(rgb3Bit_0)
            {
                w_6 = W3_F_0[qc_2];
            }
            else
            {
                w_6 = W2_F_0[qc_2];
            }
            var diff_3 : vec3<f32> = (rgb_1[i_3] - floor((vec3<f32>((64.0f - w_6)) * _S100 + vec3<f32>(w_6) * _S101 + vec3<f32>(32.0f)) * vec3<f32>(0.015625f))) * wRgb_1;
            var err_4 : f32 = dot(diff_3, diff_3);
            if(err_4 < eBestC_1)
            {
                eBestC_1 = err_4;
                bestC_1 = qc_2;
            }
            qc_2 = qc_2 + u32(1);
        }
        idxC_1[i_3] = bestC_1;
        var totErr_6 : f32 = totErr_5 + eBestC_1;
        eBestA_1 = 1.00000001504746622e+30f;
        var bestA_1 : u32 = u32(0);
        var qa_1 : u32 = u32(0);
        for(;;)
        {
            if(qa_1 < nA_0)
            {
            }
            else
            {
                break;
            }
            if(rgb3Bit_0)
            {
                w_6 = W2_F_0[qa_1];
            }
            else
            {
                w_6 = W3_F_0[qa_1];
            }
            var diff_4 : f32 = (alp_1[i_3] - floor(((64.0f - w_6) * _S102 + w_6 * _S103 + 32.0f) * 0.015625f)) * wAlp_1;
            var err_5 : f32 = diff_4 * diff_4;
            if(err_5 < eBestA_1)
            {
                eBestA_1 = err_5;
                bestA_1 = qa_1;
            }
            qa_1 = qa_1 + u32(1);
        }
        idxA_1[i_3] = bestA_1;
        var totErr_7 : f32 = totErr_6 + eBestA_1;
        i_3 = i_3 + u32(1);
        totErr_5 = totErr_7;
    }
    var _S104 : u32 = nC_0 - u32(1);
    var q0_1 : vec3<u32>;
    var q1_1 : vec3<u32>;
    if((idxC_1[i32(0)]) >= ((nC_0 >> (u32(1)))))
    {
        i_3 = u32(0);
        for(;;)
        {
            if(i_3 < u32(16))
            {
            }
            else
            {
                break;
            }
            idxC_1[i_3] = _S104 - idxC_1[i_3];
            i_3 = i_3 + u32(1);
        }
        q0_1 = _S97;
        q1_1 = _S96;
    }
    else
    {
        q0_1 = _S96;
        q1_1 = _S97;
    }
    var _S105 : u32 = nA_0 - u32(1);
    if((idxA_1[i32(0)]) >= ((nA_0 >> (u32(1)))))
    {
        i_3 = u32(0);
        for(;;)
        {
            if(i_3 < u32(16))
            {
            }
            else
            {
                break;
            }
            idxA_1[i_3] = _S105 - idxA_1[i_3];
            i_3 = i_3 + u32(1);
        }
        bestC_1 = qa1_1;
        qc_2 = qa0_1;
    }
    else
    {
        bestC_1 = qa0_1;
        qc_2 = qa1_1;
    }
    var outBits_2 : vec4<u32> = vec4<u32>(u32(0), u32(0), u32(0), u32(0));
    var pos_5 : u32 = u32(0);
    put_bits_0(&(outBits_2), &(pos_5), u32(16), u32(5));
    put_bits_0(&(outBits_2), &(pos_5), rot_1, u32(2));
    put_bits_0(&(outBits_2), &(pos_5), (idxMode_0 & (u32(1))), u32(1));
    put_bits_0(&(outBits_2), &(pos_5), q0_1.x, u32(5));
    put_bits_0(&(outBits_2), &(pos_5), q1_1.x, u32(5));
    put_bits_0(&(outBits_2), &(pos_5), q0_1.y, u32(5));
    put_bits_0(&(outBits_2), &(pos_5), q1_1.y, u32(5));
    put_bits_0(&(outBits_2), &(pos_5), q0_1.z, u32(5));
    put_bits_0(&(outBits_2), &(pos_5), q1_1.z, u32(5));
    put_bits_0(&(outBits_2), &(pos_5), bestC_1, u32(6));
    put_bits_0(&(outBits_2), &(pos_5), qc_2, u32(6));
    if(!rgb3Bit_0)
    {
        put_bits_0(&(outBits_2), &(pos_5), idxC_1[i32(0)], u32(1));
        i_3 = u32(1);
        for(;;)
        {
            if(i_3 < u32(16))
            {
            }
            else
            {
                break;
            }
            put_bits_0(&(outBits_2), &(pos_5), idxC_1[i_3], u32(2));
            i_3 = i_3 + u32(1);
        }
        put_bits_0(&(outBits_2), &(pos_5), idxA_1[i32(0)], u32(2));
        i_3 = u32(1);
        for(;;)
        {
            if(i_3 < u32(16))
            {
            }
            else
            {
                break;
            }
            put_bits_0(&(outBits_2), &(pos_5), idxA_1[i_3], u32(3));
            i_3 = i_3 + u32(1);
        }
    }
    else
    {
        put_bits_0(&(outBits_2), &(pos_5), idxA_1[i32(0)], u32(1));
        i_3 = u32(1);
        for(;;)
        {
            if(i_3 < u32(16))
            {
            }
            else
            {
                break;
            }
            put_bits_0(&(outBits_2), &(pos_5), idxA_1[i_3], u32(2));
            i_3 = i_3 + u32(1);
        }
        put_bits_0(&(outBits_2), &(pos_5), idxC_1[i32(0)], u32(2));
        i_3 = u32(1);
        for(;;)
        {
            if(i_3 < u32(16))
            {
            }
            else
            {
                break;
            }
            put_bits_0(&(outBits_2), &(pos_5), idxC_1[i_3], u32(3));
            i_3 = i_3 + u32(1);
        }
    }
    var res_2 : Bc7Cand_0;
    res_2.bits_0 = outBits_2;
    res_2.err_0 = totErr_5;
    return res_2;
}

@compute
@workgroup_size(8, 8, 1)
fn cs_encode_bcn_pair(@builtin(global_invocation_id) gid_1 : vec3<u32>)
{
    var srcW_0 : u32 = u_bcn_0.dims_0.x;
    var srcH_0 : u32 = u_bcn_0.dims_0.y;
    var _S106 : u32 = max(((srcH_0 + u32(3)) >> (u32(2))), u32(1));
    var _S107 : u32 = gid_1.x;
    var normalW_0 : bool;
    if(_S107 >= (max(((srcW_0 + u32(3)) >> (u32(2))), u32(1))))
    {
        normalW_0 = true;
    }
    else
    {
        normalW_0 = (gid_1.y) >= _S106;
    }
    if(normalW_0)
    {
        return;
    }
    var flags_0 : u32 = u_bcn_0.dims_0.w;
    var skipTex0_0 : bool = ((flags_0 & (u32(4)))) != u32(0);
    var skipTex1_0 : bool = ((flags_0 & (u32(8)))) != u32(0);
    if(skipTex0_0)
    {
        normalW_0 = skipTex1_0;
    }
    else
    {
        normalW_0 = false;
    }
    if(normalW_0)
    {
        return;
    }
    var _S108 : vec2<i32> = vec2<i32>(i32(srcW_0) - i32(1), i32(srcH_0) - i32(1));
    var _S109 : vec2<i32> = vec2<i32>(gid_1.xy * vec2<u32>(u32(4)));
    var outIdx_0 : u32 = gid_1.y * u_bcn_0.dims_0.z + _S107;
    var uniW_0 : bool = ((flags_0 & (u32(16)))) != u32(0);
    var dy_0 : u32;
    var dx_0 : u32;
    var wN_0 : vec4<f32>;
    if(!skipTex0_0)
    {
        var px0_0 : array<vec4<f32>, i32(16)>;
        dy_0 = u32(0);
        for(;;)
        {
            if(dy_0 < u32(4))
            {
            }
            else
            {
                break;
            }
            dx_0 = u32(0);
            for(;;)
            {
                if(dx_0 < u32(4))
                {
                }
                else
                {
                    break;
                }
                var _S110 : vec3<i32> = vec3<i32>(min(_S109 + vec2<i32>(i32(dx_0), i32(dy_0)), _S108), i32(0));
                px0_0[dy_0 * u32(4) + dx_0] = round(clamp((textureLoad((src0_0), ((_S110)).xy, ((_S110)).z)), vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f), vec4<f32>(1.0f, 1.0f, 1.0f, 1.0f)) * vec4<f32>(255.0f));
                dx_0 = dx_0 + u32(1);
            }
            dy_0 = dy_0 + u32(1);
        }
        if(uniW_0)
        {
            wN_0 = vec4<f32>(1.0f, 1.0f, 1.0f, 1.0f);
        }
        else
        {
            wN_0 = vec4<f32>(1.0f, 1.25f, 0.85000002384185791f, 1.14999997615814209f);
        }
        bcOut0_0[outIdx_0] = encode_bc7_mode6_0(px0_0, wN_0).bits_0;
    }
    if(!skipTex1_0)
    {
        var px1_0 : array<vec4<f32>, i32(16)>;
        dy_0 = u32(0);
        for(;;)
        {
            if(dy_0 < u32(4))
            {
            }
            else
            {
                break;
            }
            dx_0 = u32(0);
            for(;;)
            {
                if(dx_0 < u32(4))
                {
                }
                else
                {
                    break;
                }
                var _S111 : vec3<i32> = vec3<i32>(min(_S109 + vec2<i32>(i32(dx_0), i32(dy_0)), _S108), i32(0));
                px1_0[dy_0 * u32(4) + dx_0] = round(clamp((textureLoad((src1_0), ((_S111)).xy, ((_S111)).z)), vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f), vec4<f32>(1.0f, 1.0f, 1.0f, 1.0f)) * vec4<f32>(255.0f));
                dx_0 = dx_0 + u32(1);
            }
            dy_0 = dy_0 + u32(1);
        }
        if(((flags_0 & (u32(2)))) != u32(0))
        {
            var nx_0 : array<f32, i32(16)>;
            var ny_0 : array<f32, i32(16)>;
            dx_0 = u32(0);
            for(;;)
            {
                if(dx_0 < u32(16))
                {
                }
                else
                {
                    break;
                }
                nx_0[dx_0] = px1_0[dx_0].x;
                ny_0[dx_0] = px1_0[dx_0].y;
                dx_0 = dx_0 + u32(1);
            }
            var rBlk_0 : vec2<u32> = encode_bc4_channel_0(nx_0);
            var gBlk_0 : vec2<u32> = encode_bc4_channel_0(ny_0);
            bcOut1_0[outIdx_0] = vec4<u32>(rBlk_0.x, rBlk_0.y, gBlk_0.x, gBlk_0.y);
        }
        else
        {
            if(((flags_0 & (u32(256)))) != u32(0))
            {
                normalW_0 = !uniW_0;
            }
            else
            {
                normalW_0 = false;
            }
            if(uniW_0)
            {
                wN_0 = vec4<f32>(1.0f, 1.0f, 1.0f, 1.0f);
            }
            else
            {
                if(normalW_0)
                {
                    wN_0 = vec4<f32>(2.79999995231628418f, 2.79999995231628418f, 0.75f, 0.89999997615814209f);
                }
                else
                {
                    wN_0 = vec4<f32>(1.45000004768371582f, 1.45000004768371582f, 1.0f, 0.85000002384185791f);
                }
            }
            var _S112 : Bc7Cand_0 = encode_bc7_mode6_0(px1_0, wN_0);
            var best1_0 : Bc7Cand_0;
            if(((flags_0 & (u32(1)))) != u32(0))
            {
                best1_0 = _S112;
                dx_0 = u32(1);
                for(;;)
                {
                    if(dx_0 <= u32(2))
                    {
                    }
                    else
                    {
                        break;
                    }
                    var m5_0 : Bc7Cand_0 = encode_bc7_mode5_0(px1_0, dx_0, wN_0);
                    var best1_1 : Bc7Cand_0;
                    if((m5_0.err_0) < (best1_0.err_0))
                    {
                        best1_1 = m5_0;
                    }
                    else
                    {
                        best1_1 = best1_0;
                    }
                    if(normalW_0)
                    {
                        var m4a_0 : Bc7Cand_0 = encode_bc7_mode4_0(px1_0, dx_0, u32(0), wN_0);
                        var best1_2 : Bc7Cand_0;
                        if((m4a_0.err_0) < (best1_1.err_0))
                        {
                            best1_2 = m4a_0;
                        }
                        else
                        {
                            best1_2 = best1_1;
                        }
                        var m4b_0 : Bc7Cand_0 = encode_bc7_mode4_0(px1_0, dx_0, u32(1), wN_0);
                        var best1_3 : Bc7Cand_0;
                        if((m4b_0.err_0) < (best1_2.err_0))
                        {
                            best1_3 = m4b_0;
                        }
                        else
                        {
                            best1_3 = best1_2;
                        }
                        best1_0 = best1_3;
                    }
                    else
                    {
                        best1_0 = best1_1;
                    }
                    dx_0 = dx_0 + u32(1);
                }
            }
            else
            {
                best1_0 = _S112;
            }
            bcOut1_0[outIdx_0] = best1_0.bits_0;
        }
    }
    return;
}

