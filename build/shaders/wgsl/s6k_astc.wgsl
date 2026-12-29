struct AstcCfg_std140_0
{
    @align(16) dims_0 : vec4<u32>,
};

@binding(0) @group(0) var<uniform> u_astc_0 : AstcCfg_std140_0;
@binding(2) @group(0) var src1_0 : texture_2d<f32>;

@binding(5) @group(0) var<storage, read_write> astcOut0_0 : array<vec4<u32>>;

@binding(1) @group(0) var src0_0 : texture_2d<f32>;

@binding(6) @group(0) var<storage, read_write> astcOut1_0 : array<vec4<u32>>;

struct AstcCand_0
{
     bits_0 : vec4<u32>,
     err_0 : f32,
};

fn astc_encode_void_extent_0( px_0 : ptr<function, array<vec4<f32>, i32(16)>>,  chW_0 : vec4<f32>) -> AstcCand_0
{
    const _S1 : vec4<f32> = vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f);
    var i_0 : u32 = u32(0);
    var avg_0 : vec4<f32> = _S1;
    loop
    {
        if((i_0 < u32(16)))
        {
        }
        else
        {
            break;
        }
        var avg_1 : vec4<f32> = avg_0 + (*px_0)[i_0];
        i_0 = i_0 + u32(1);
        avg_0 = avg_1;
    }
    var avg_2 : vec4<f32> = avg_0 * vec4<f32>(0.0625f);
    var r_0 : u32 = u32(clamp(round(avg_2.x), 0.0f, 255.0f));
    var g_0 : u32 = u32(clamp(round(avg_2.y), 0.0f, 255.0f));
    var b_0 : u32 = u32(clamp(round(avg_2.z), 0.0f, 255.0f));
    var a_0 : u32 = u32(clamp(round(avg_2.w), 0.0f, 255.0f));
    var _S2 : vec4<f32> = vec4<f32>(f32(r_0), f32(g_0), f32(b_0), f32(a_0));
    i_0 = u32(0);
    var err_1 : f32 = 0.0f;
    loop
    {
        if((i_0 < u32(16)))
        {
        }
        else
        {
            break;
        }
        var d_0 : vec4<f32> = ((*px_0)[i_0] - _S2) * chW_0;
        var err_2 : f32 = err_1 + dot(d_0, d_0);
        i_0 = i_0 + u32(1);
        err_1 = err_2;
    }
    var c_0 : AstcCand_0;
    c_0.bits_0 = vec4<u32>(u32(4294966780), u32(4294967295), ((r_0 * u32(257)) | ((((g_0 * u32(257)) << (u32(16)))))), ((b_0 * u32(257)) | ((((a_0 * u32(257)) << (u32(16)))))));
    c_0.err_0 = err_1;
    return c_0;
}

fn astc_w4_0( q_0 : u32) -> f32
{
    switch(q_0)
    {
    case u32(0):
        {
            return 0.0f;
        }
    case u32(1):
        {
            return 4.0f;
        }
    case u32(2):
        {
            return 8.0f;
        }
    case u32(3):
        {
            return 12.0f;
        }
    case u32(4):
        {
            return 17.0f;
        }
    case u32(5):
        {
            return 21.0f;
        }
    case u32(6):
        {
            return 25.0f;
        }
    case u32(7):
        {
            return 29.0f;
        }
    case u32(8):
        {
            return 35.0f;
        }
    case u32(9):
        {
            return 39.0f;
        }
    case u32(10):
        {
            return 43.0f;
        }
    case u32(11):
        {
            return 47.0f;
        }
    case u32(12):
        {
            return 52.0f;
        }
    case u32(13):
        {
            return 56.0f;
        }
    case u32(14):
        {
            return 60.0f;
        }
    default :
        {
            return 64.0f;
        }
    }
}

fn astc_pca_endpoints4_0( px_1 : ptr<function, array<vec4<f32>, i32(16)>>,  chW_1 : vec4<f32>,  ep0_0 : ptr<function, vec4<f32>>,  ep1_0 : ptr<function, vec4<f32>>)
{
    var acc_0 : vec4<f32>;
    const _S3 : vec4<f32> = vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f);
    var i_1 : u32 = u32(0);
    var mu_0 : vec4<f32> = _S3;
    loop
    {
        if((i_1 < u32(16)))
        {
        }
        else
        {
            break;
        }
        var mu_1 : vec4<f32> = mu_0 + (*px_1)[i_1];
        i_1 = i_1 + u32(1);
        mu_0 = mu_1;
    }
    var mu_2 : vec4<f32> = mu_0 * vec4<f32>(0.0625f);
    var dSeedLen2_0 : f32 = 0.0f;
    var dSeed_0 : vec4<f32> = _S3;
    i_1 = u32(0);
    loop
    {
        if((i_1 < u32(16)))
        {
        }
        else
        {
            break;
        }
        var d_1 : vec4<f32> = ((*px_1)[i_1] - mu_2) * chW_1;
        var dl2_0 : f32 = dot(d_1, d_1);
        if((dl2_0 > dSeedLen2_0))
        {
            dSeedLen2_0 = dl2_0;
            dSeed_0 = d_1;
        }
        i_1 = i_1 + u32(1);
    }
    var dir_0 : vec4<f32>;
    if((dSeedLen2_0 > 9.99999997475242708e-07f))
    {
        dir_0 = dSeed_0 * vec4<f32>(inverseSqrt(dSeedLen2_0));
    }
    else
    {
        dir_0 = vec4<f32>(0.5f, 0.5f, 0.5f, 0.5f);
    }
    var dir_1 : vec4<f32> = dir_0;
    var it_0 : u32 = u32(0);
    loop
    {
        if((it_0 < u32(3)))
        {
        }
        else
        {
            break;
        }
        i_1 = u32(0);
        acc_0 = _S3;
        loop
        {
            if((i_1 < u32(16)))
            {
            }
            else
            {
                break;
            }
            var d_2 : vec4<f32> = ((*px_1)[i_1] - mu_2) * chW_1;
            var acc_1 : vec4<f32> = acc_0 + d_2 * vec4<f32>(dot(d_2, dir_1));
            i_1 = i_1 + u32(1);
            acc_0 = acc_1;
        }
        var l2_0 : f32 = dot(acc_0, acc_0);
        if((l2_0 > 9.99999997475242708e-07f))
        {
            dir_1 = acc_0 * vec4<f32>(inverseSqrt(l2_0));
        }
        else
        {
            dir_1 = dir_0;
        }
        it_0 = it_0 + u32(1);
    }
    var tMin_0 : f32 = 1.0e+09f;
    var tMax_0 : f32 = -1.0e+09f;
    i_1 = u32(0);
    loop
    {
        if((i_1 < u32(16)))
        {
        }
        else
        {
            break;
        }
        var t_0 : f32 = dot(((*px_1)[i_1] - mu_2) * chW_1, dir_1);
        var _S4 : f32 = min(tMin_0, t_0);
        var _S5 : f32 = max(tMax_0, t_0);
        var _S6 : u32 = i_1 + u32(1);
        tMin_0 = _S4;
        tMax_0 = _S5;
        i_1 = _S6;
    }
    var invW_0 : vec4<f32> = vec4<f32>(1.0f, 1.0f, 1.0f, 1.0f) / max(chW_1, vec4<f32>(9.9999997473787516e-05f, 9.9999997473787516e-05f, 9.9999997473787516e-05f, 9.9999997473787516e-05f));
    const _S7 : vec4<f32> = vec4<f32>(255.0f, 255.0f, 255.0f, 255.0f);
    (*ep0_0) = clamp(mu_2 + dir_1 * vec4<f32>(tMin_0) * invW_0, _S3, _S7);
    var _S8 : vec4<f32> = clamp(mu_2 + dir_1 * vec4<f32>(tMax_0) * invW_0, _S3, _S7);
    (*ep1_0) = _S8;
    var dSpan_0 : vec4<f32> = (_S8 - (*ep0_0)) * chW_1;
    var dLen2_0 : f32 = dot(dSpan_0, dSpan_0);
    if((dLen2_0 > 9.9999997473787516e-05f))
    {
        var _S9 : f32 = 1.0f / dLen2_0;
        i_1 = u32(0);
        var a00_0 : f32 = 0.0f;
        var a01_0 : f32 = 0.0f;
        var a11_0 : f32 = 0.0f;
        acc_0 = _S3;
        var b1_0 : vec4<f32> = _S3;
        loop
        {
            if((i_1 < u32(16)))
            {
            }
            else
            {
                break;
            }
            var w1_0 : f32 = astc_w4_0(u32(clamp(round(clamp(dot(((*px_1)[i_1] - (*ep0_0)) * chW_1, dSpan_0) * _S9, 0.0f, 1.0f) * 15.0f), 0.0f, 15.0f))) * 0.015625f;
            var w0_0 : f32 = 1.0f - w1_0;
            var a00_1 : f32 = a00_0 + w0_0 * w0_0;
            var a01_1 : f32 = a01_0 + w0_0 * w1_0;
            var a11_1 : f32 = a11_0 + w1_0 * w1_0;
            var b0_0 : vec4<f32> = acc_0 + (*px_1)[i_1] * vec4<f32>(w0_0);
            var b1_1 : vec4<f32> = b1_0 + (*px_1)[i_1] * vec4<f32>(w1_0);
            i_1 = i_1 + u32(1);
            a00_0 = a00_1;
            a01_0 = a01_1;
            a11_0 = a11_1;
            acc_0 = b0_0;
            b1_0 = b1_1;
        }
        var det_0 : f32 = a00_0 * a11_0 - a01_0 * a01_0;
        if((det_0 > 9.9999997473787516e-05f))
        {
            var _S10 : vec4<f32> = vec4<f32>((1.0f / det_0));
            (*ep0_0) = clamp((acc_0 * vec4<f32>(a11_0) - b1_0 * vec4<f32>(a01_0)) * _S10, _S3, _S7);
            (*ep1_0) = clamp((b1_0 * vec4<f32>(a00_0) - acc_0 * vec4<f32>(a01_0)) * _S10, _S3, _S7);
        }
    }
    return;
}

fn astc_unq192_0( trit_0 : u32,  m6_0 : u32) -> u32
{
    var A_0 : u32;
    if(((m6_0 & (u32(1)))) != u32(0))
    {
        A_0 = u32(511);
    }
    else
    {
        A_0 = u32(0);
    }
    return (((A_0 & (u32(128)))) | ((((((trit_0 * u32(5) + ((((((((m6_0 >> (u32(1)))) & (u32(31)))) << (u32(4)))) | (((((m6_0 >> (u32(5)))) & (u32(1)))))))) ^ (A_0))) >> (u32(2))))));
}

fn astc_quant192_0( xf_0 : f32) -> vec3<u32>
{
    var x_0 : u32 = u32(clamp(round(xf_0), 0.0f, 255.0f));
    var a_1 : u32;
    if((x_0 >= u32(128)))
    {
        a_1 = u32(1);
    }
    else
    {
        a_1 = u32(0);
    }
    var xFold_0 : u32;
    if(a_1 != u32(0))
    {
        xFold_0 = u32(255) - x_0;
    }
    else
    {
        xFold_0 = x_0;
    }
    var _S11 : i32 = clamp(i32(round(f32(xFold_0) * 0.75396823883056641f)), i32(0), i32(95));
    var bestErr_0 : u32 = u32(9999);
    var bestT_0 : u32 = u32(0);
    var bestM_0 : u32 = u32(0);
    var bestU_0 : u32 = u32(0);
    var d_3 : i32 = i32(-1);
    loop
    {
        if((d_3 <= i32(1)))
        {
        }
        else
        {
            break;
        }
        var _S12 : u32 = u32(clamp(_S11 + d_3, i32(0), i32(95)));
        var u_0 : u32 = _S12 / u32(3);
        var tr_0 : u32 = _S12 - u_0 * u32(3);
        var m_0 : u32 = (((u_0 << (u32(1)))) | (a_1));
        var uq_0 : u32 = astc_unq192_0(tr_0, m_0);
        var e_0 : u32;
        if((uq_0 > x_0))
        {
            e_0 = uq_0 - x_0;
        }
        else
        {
            e_0 = x_0 - uq_0;
        }
        if((e_0 < bestErr_0))
        {
            bestErr_0 = e_0;
            bestT_0 = tr_0;
            bestM_0 = m_0;
            bestU_0 = uq_0;
        }
        d_3 = d_3 + i32(1);
    }
    return vec3<u32>(bestT_0, bestM_0, bestU_0);
}

fn astc_encode_trit5_0( t0_0 : u32,  t1_0 : u32,  t2_0 : u32,  t3_0 : u32,  t4_0 : u32) -> u32
{
    var _S13 : bool = t2_0 == u32(2);
    var _S14 : bool;
    if(_S13)
    {
        _S14 = t1_0 == u32(2);
    }
    else
    {
        _S14 = false;
    }
    var C_0 : u32;
    if(_S14)
    {
        C_0 = (((t0_0 & (u32(3)))) | (u32(12)));
    }
    else
    {
        if(_S13)
        {
            C_0 = (((((((t1_0 & (u32(1)))) << (u32(4)))) | (((((t0_0 & (u32(3)))) << (u32(2))))))) | (u32(3)));
        }
        else
        {
            C_0 = (((((((t2_0 & (u32(1)))) << (u32(4)))) | (((((t1_0 & (u32(3)))) << (u32(2))))))) | (((t0_0 & (u32(3))))));
        }
    }
    var _S15 : bool = t4_0 == u32(2);
    if(_S15)
    {
        _S14 = t3_0 == u32(2);
    }
    else
    {
        _S14 = false;
    }
    if(_S14)
    {
        return (((((((C_0 & (u32(28)))) << (u32(3)))) | (u32(28)))) | (((C_0 & (u32(3))))));
    }
    else
    {
        if(_S15)
        {
            return (((((((t3_0 & (u32(1)))) << (u32(7)))) | (u32(96)))) | (C_0));
        }
    }
    return (((((((t4_0 & (u32(1)))) << (u32(7)))) | (((((t3_0 & (u32(3)))) << (u32(5))))))) | (C_0));
}

fn astc_or_word_0( w_0 : ptr<function, vec4<u32>>,  idx_0 : u32,  val_0 : u32)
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

fn astc_put_bits_0( w_1 : ptr<function, vec4<u32>>,  pos_0 : ptr<function, u32>,  val_1 : u32,  nbits_0 : u32)
{
    var wi_0 : u32 = ((*pos_0) >> (u32(5)));
    var bo_0 : u32 = ((*pos_0) & (u32(31)));
    var v_0 : u32 = (val_1 & ((((u32(1) << (nbits_0))) - u32(1))));
    astc_or_word_0(&((*w_1)), wi_0, (v_0 << (bo_0)));
    if(((bo_0 + nbits_0) > u32(32)))
    {
        astc_or_word_0(&((*w_1)), wi_0 + u32(1), (v_0 >> ((u32(32) - bo_0))));
    }
    (*pos_0) = (*pos_0) + nbits_0;
    return;
}

fn astc_pack_bise6_192_0( blk_0 : ptr<function, vec4<u32>>,  t0_1 : u32,  m0_0 : u32,  t1_1 : u32,  m1_0 : u32,  t2_1 : u32,  m2_0 : u32,  t3_1 : u32,  m3_0 : u32,  t4_1 : u32,  m4_0 : u32,  t5_0 : u32,  m5_0 : u32)
{
    var T0_0 : u32 = astc_encode_trit5_0(t0_1, t1_1, t2_1, t3_1, t4_1);
    var pos_1 : u32 = u32(17);
    astc_put_bits_0(&((*blk_0)), &(pos_1), m0_0, u32(6));
    astc_put_bits_0(&((*blk_0)), &(pos_1), (T0_0 & (u32(3))), u32(2));
    astc_put_bits_0(&((*blk_0)), &(pos_1), m1_0, u32(6));
    astc_put_bits_0(&((*blk_0)), &(pos_1), (((T0_0 >> (u32(2)))) & (u32(3))), u32(2));
    astc_put_bits_0(&((*blk_0)), &(pos_1), m2_0, u32(6));
    astc_put_bits_0(&((*blk_0)), &(pos_1), (((T0_0 >> (u32(4)))) & (u32(1))), u32(1));
    astc_put_bits_0(&((*blk_0)), &(pos_1), m3_0, u32(6));
    astc_put_bits_0(&((*blk_0)), &(pos_1), (((T0_0 >> (u32(5)))) & (u32(3))), u32(2));
    astc_put_bits_0(&((*blk_0)), &(pos_1), m4_0, u32(6));
    astc_put_bits_0(&((*blk_0)), &(pos_1), (((T0_0 >> (u32(7)))) & (u32(1))), u32(1));
    astc_put_bits_0(&((*blk_0)), &(pos_1), m5_0, u32(6));
    astc_put_bits_0(&((*blk_0)), &(pos_1), (t5_0 & (u32(3))), u32(2));
    return;
}

fn astc_encode_rgb_4b_192_0( px_2 : ptr<function, array<vec4<f32>, i32(16)>>,  ep0_1 : vec4<f32>,  ep1_1 : vec4<f32>,  chW_2 : vec4<f32>,  resSq_0 : ptr<function, vec4<f32>>) -> AstcCand_0
{
    var qr0_0 : vec3<u32> = astc_quant192_0(ep0_1.x);
    var qr1_0 : vec3<u32> = astc_quant192_0(ep1_1.x);
    var qg0_0 : vec3<u32> = astc_quant192_0(ep0_1.y);
    var qg1_0 : vec3<u32> = astc_quant192_0(ep1_1.y);
    var qb0_0 : vec3<u32> = astc_quant192_0(ep0_1.z);
    var qb1_0 : vec3<u32> = astc_quant192_0(ep1_1.z);
    var qr0_1 : vec3<u32>;
    var qg0_1 : vec3<u32>;
    var qb0_1 : vec3<u32>;
    var qr1_1 : vec3<u32>;
    var qg1_1 : vec3<u32>;
    var qb1_1 : vec3<u32>;
    if(((qr0_0.z + qg0_0.z + qb0_0.z) > (qr1_0.z + qg1_0.z + qb1_0.z)))
    {
        qr0_1 = qr1_0;
        qg0_1 = qg1_0;
        qb0_1 = qb1_0;
        qr1_1 = qr0_0;
        qg1_1 = qg0_0;
        qb1_1 = qb0_0;
    }
    else
    {
        qr0_1 = qr0_0;
        qg0_1 = qg0_0;
        qb0_1 = qb0_0;
        qr1_1 = qr1_0;
        qg1_1 = qg1_0;
        qb1_1 = qb1_0;
    }
    var c0_0 : vec3<f32> = vec3<f32>(f32(qr0_1.z), f32(qg0_1.z), f32(qb0_1.z));
    var c1_0 : vec3<f32> = vec3<f32>(f32(qr1_1.z), f32(qg1_1.z), f32(qb1_1.z));
    var _S16 : vec3<f32> = chW_2.xyz;
    var dSpan_1 : vec3<f32> = (c1_0 - c0_0) * _S16;
    var dLen2_1 : f32 = dot(dSpan_1, dSpan_1);
    var _S17 : f32;
    if((dLen2_1 > 9.99999997475242708e-07f))
    {
        _S17 = 1.0f / dLen2_1;
    }
    else
    {
        _S17 = 0.0f;
    }
    (*resSq_0) = vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f);
    var i_2 : u32 = u32(0);
    var ws0_0 : u32 = u32(0);
    var ws1_0 : u32 = u32(0);
    loop
    {
        if((i_2 < u32(16)))
        {
        }
        else
        {
            break;
        }
        var q_1 : u32 = u32(clamp(round(clamp(dot(((*px_2)[i_2].xyz - c0_0) * _S16, dSpan_1) * _S17, 0.0f, 1.0f) * 15.0f), 0.0f, 15.0f));
        var w_2 : f32 = astc_w4_0(q_1);
        var diff_0 : vec4<f32> = ((*px_2)[i_2] - vec4<f32>(floor((c0_0 * vec3<f32>((64.0f - w_2)) + c1_0 * vec3<f32>(w_2) + vec3<f32>(32.0f)) * vec3<f32>(0.015625f)), 255.0f)) * chW_2;
        (*resSq_0) = (*resSq_0) + diff_0 * diff_0;
        if((i_2 < u32(8)))
        {
            ws0_0 = (ws0_0 | (((q_1 << ((i_2 * u32(4)))))));
        }
        else
        {
            ws1_0 = (ws1_0 | (((q_1 << (((i_2 - u32(8)) * u32(4)))))));
        }
        i_2 = i_2 + u32(1);
    }
    var blk_1 : vec4<u32> = vec4<u32>(u32(66114), u32(0), u32(0), u32(0));
    astc_pack_bise6_192_0(&(blk_1), qr0_1.x, qr0_1.y, qr1_1.x, qr1_1.y, qg0_1.x, qg0_1.y, qg1_1.x, qg1_1.y, qb0_1.x, qb0_1.y, qb1_1.x, qb1_1.y);
    blk_1[i32(3)] = ((blk_1[i32(3)]) | ((reverseBits(ws0_0))));
    blk_1[i32(2)] = ((blk_1[i32(2)]) | ((reverseBits(ws1_0))));
    var outC_0 : AstcCand_0;
    outC_0.bits_0 = blk_1;
    outC_0.err_0 = (*resSq_0).x + (*resSq_0).y + (*resSq_0).z + (*resSq_0).w;
    return outC_0;
}

fn astc_w3_0( q_2 : u32) -> f32
{
    switch(q_2)
    {
    case u32(0):
        {
            return 0.0f;
        }
    case u32(1):
        {
            return 9.0f;
        }
    case u32(2):
        {
            return 18.0f;
        }
    case u32(3):
        {
            return 27.0f;
        }
    case u32(4):
        {
            return 37.0f;
        }
    case u32(5):
        {
            return 46.0f;
        }
    case u32(6):
        {
            return 55.0f;
        }
    default :
        {
            return 64.0f;
        }
    }
}

fn astc_pack_bise8_0( blk_2 : ptr<function, vec4<u32>>,  b_1 : u32,  t0_2 : u32,  m0_1 : u32,  t1_2 : u32,  m1_1 : u32,  t2_2 : u32,  m2_1 : u32,  t3_2 : u32,  m3_1 : u32,  t4_2 : u32,  m4_1 : u32,  t5_1 : u32,  m5_1 : u32,  t6_0 : u32,  m6_1 : u32,  t7_0 : u32,  m7_0 : u32)
{
    var T0_1 : u32 = astc_encode_trit5_0(t0_2, t1_2, t2_2, t3_2, t4_2);
    var T1_0 : u32 = astc_encode_trit5_0(t5_1, t6_0, t7_0, u32(0), u32(0));
    var pos_2 : u32 = u32(17);
    astc_put_bits_0(&((*blk_2)), &(pos_2), m0_1, b_1);
    astc_put_bits_0(&((*blk_2)), &(pos_2), (T0_1 & (u32(3))), u32(2));
    astc_put_bits_0(&((*blk_2)), &(pos_2), m1_1, b_1);
    astc_put_bits_0(&((*blk_2)), &(pos_2), (((T0_1 >> (u32(2)))) & (u32(3))), u32(2));
    astc_put_bits_0(&((*blk_2)), &(pos_2), m2_1, b_1);
    astc_put_bits_0(&((*blk_2)), &(pos_2), (((T0_1 >> (u32(4)))) & (u32(1))), u32(1));
    astc_put_bits_0(&((*blk_2)), &(pos_2), m3_1, b_1);
    astc_put_bits_0(&((*blk_2)), &(pos_2), (((T0_1 >> (u32(5)))) & (u32(3))), u32(2));
    astc_put_bits_0(&((*blk_2)), &(pos_2), m4_1, b_1);
    astc_put_bits_0(&((*blk_2)), &(pos_2), (((T0_1 >> (u32(7)))) & (u32(1))), u32(1));
    astc_put_bits_0(&((*blk_2)), &(pos_2), m5_1, b_1);
    astc_put_bits_0(&((*blk_2)), &(pos_2), (T1_0 & (u32(3))), u32(2));
    astc_put_bits_0(&((*blk_2)), &(pos_2), m6_1, b_1);
    astc_put_bits_0(&((*blk_2)), &(pos_2), (((T1_0 >> (u32(2)))) & (u32(3))), u32(2));
    astc_put_bits_0(&((*blk_2)), &(pos_2), m7_0, b_1);
    astc_put_bits_0(&((*blk_2)), &(pos_2), (((T1_0 >> (u32(4)))) & (u32(1))), u32(1));
    return;
}

fn astc_encode_rgba_3b_192_0( px_3 : ptr<function, array<vec4<f32>, i32(16)>>,  ep0_2 : vec4<f32>,  ep1_2 : vec4<f32>,  chW_3 : vec4<f32>,  resSq_1 : ptr<function, vec4<f32>>) -> AstcCand_0
{
    var qr0_2 : vec3<u32> = astc_quant192_0(ep0_2.x);
    var qr1_2 : vec3<u32> = astc_quant192_0(ep1_2.x);
    var qg0_2 : vec3<u32> = astc_quant192_0(ep0_2.y);
    var qg1_2 : vec3<u32> = astc_quant192_0(ep1_2.y);
    var qb0_2 : vec3<u32> = astc_quant192_0(ep0_2.z);
    var qb1_2 : vec3<u32> = astc_quant192_0(ep1_2.z);
    var qa0_0 : vec3<u32> = astc_quant192_0(ep0_2.w);
    var qa1_0 : vec3<u32> = astc_quant192_0(ep1_2.w);
    var qr0_3 : vec3<u32>;
    var qg0_3 : vec3<u32>;
    var qb0_3 : vec3<u32>;
    var qa0_1 : vec3<u32>;
    var qr1_3 : vec3<u32>;
    var qg1_3 : vec3<u32>;
    var qb1_3 : vec3<u32>;
    var qa1_1 : vec3<u32>;
    if(((qr0_2.z + qg0_2.z + qb0_2.z) > (qr1_2.z + qg1_2.z + qb1_2.z)))
    {
        qr0_3 = qr1_2;
        qg0_3 = qg1_2;
        qb0_3 = qb1_2;
        qa0_1 = qa1_0;
        qr1_3 = qr0_2;
        qg1_3 = qg0_2;
        qb1_3 = qb0_2;
        qa1_1 = qa0_0;
    }
    else
    {
        qr0_3 = qr0_2;
        qg0_3 = qg0_2;
        qb0_3 = qb0_2;
        qa0_1 = qa0_0;
        qr1_3 = qr1_2;
        qg1_3 = qg1_2;
        qb1_3 = qb1_2;
        qa1_1 = qa1_0;
    }
    var c0_1 : vec4<f32> = vec4<f32>(f32(qr0_3.z), f32(qg0_3.z), f32(qb0_3.z), f32(qa0_1.z));
    var c1_1 : vec4<f32> = vec4<f32>(f32(qr1_3.z), f32(qg1_3.z), f32(qb1_3.z), f32(qa1_1.z));
    var dSpan_2 : vec4<f32> = (c1_1 - c0_1) * chW_3;
    var dLen2_2 : f32 = dot(dSpan_2, dSpan_2);
    var _S18 : f32;
    if((dLen2_2 > 9.99999997475242708e-07f))
    {
        _S18 = 1.0f / dLen2_2;
    }
    else
    {
        _S18 = 0.0f;
    }
    (*resSq_1) = vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f);
    var i_3 : u32 = u32(0);
    var ws0_1 : u32 = u32(0);
    var ws1_1 : u32 = u32(0);
    loop
    {
        if((i_3 < u32(16)))
        {
        }
        else
        {
            break;
        }
        var q_3 : u32 = u32(clamp(round(clamp(dot(((*px_3)[i_3] - c0_1) * chW_3, dSpan_2) * _S18, 0.0f, 1.0f) * 7.0f), 0.0f, 7.0f));
        var w_3 : f32 = astc_w3_0(q_3);
        var diff_1 : vec4<f32> = ((*px_3)[i_3] - floor((c0_1 * vec4<f32>((64.0f - w_3)) + c1_1 * vec4<f32>(w_3) + vec4<f32>(32.0f)) * vec4<f32>(0.015625f))) * chW_3;
        (*resSq_1) = (*resSq_1) + diff_1 * diff_1;
        var bitPos_0 : u32 = i_3 * u32(3);
        if((bitPos_0 < u32(32)))
        {
            var ws0_2 : u32 = (ws0_1 | (((q_3 << (bitPos_0)))));
            var ws1_2 : u32;
            if(((bitPos_0 + u32(3)) > u32(32)))
            {
                ws1_2 = (ws1_1 | (((q_3 >> ((u32(32) - bitPos_0))))));
            }
            else
            {
                ws1_2 = ws1_1;
            }
            ws0_1 = ws0_2;
            ws1_1 = ws1_2;
        }
        else
        {
            ws1_1 = (ws1_1 | (((q_3 << ((bitPos_0 - u32(32)))))));
        }
        i_3 = i_3 + u32(1);
    }
    var blk_3 : vec4<u32> = vec4<u32>(u32(98387), u32(0), u32(0), u32(0));
    astc_pack_bise8_0(&(blk_3), u32(6), qr0_3.x, qr0_3.y, qr1_3.x, qr1_3.y, qg0_3.x, qg0_3.y, qg1_3.x, qg1_3.y, qb0_3.x, qb0_3.y, qb1_3.x, qb1_3.y, qa0_1.x, qa0_1.y, qa1_1.x, qa1_1.y);
    blk_3[i32(3)] = ((blk_3[i32(3)]) | ((reverseBits(ws0_1))));
    blk_3[i32(2)] = ((blk_3[i32(2)]) | ((reverseBits(ws1_1))));
    var outC_1 : AstcCand_0;
    outC_1.bits_0 = blk_3;
    outC_1.err_0 = (*resSq_1).x + (*resSq_1).y + (*resSq_1).z + (*resSq_1).w;
    return outC_1;
}

fn astc_unq48_0( trit_1 : u32,  m4_2 : u32) -> u32
{
    var A_1 : u32;
    if(((m4_2 & (u32(1)))) != u32(0))
    {
        A_1 = u32(511);
    }
    else
    {
        A_1 = u32(0);
    }
    var dcb_0 : u32 = (((m4_2 >> (u32(1)))) & (u32(7)));
    return (((A_1 & (u32(128)))) | ((((((trit_1 * u32(22) + ((((dcb_0 << (u32(6)))) | (dcb_0)))) ^ (A_1))) >> (u32(2))))));
}

fn astc_quant48_0( xf_1 : f32) -> vec3<u32>
{
    var x_1 : u32 = u32(clamp(round(xf_1), 0.0f, 255.0f));
    var a_2 : u32;
    if((x_1 >= u32(128)))
    {
        a_2 = u32(1);
    }
    else
    {
        a_2 = u32(0);
    }
    var xFold_1 : u32;
    if(a_2 != u32(0))
    {
        xFold_1 = u32(255) - x_1;
    }
    else
    {
        xFold_1 = x_1;
    }
    var _S19 : i32 = clamp(i32(round(f32(xFold_1) * 0.18548387289047241f)), i32(0), i32(23));
    var bestErr_1 : u32 = u32(9999);
    var bestT_1 : u32 = u32(0);
    var bestM_1 : u32 = u32(0);
    var bestU_1 : u32 = u32(0);
    var d_4 : i32 = i32(-1);
    loop
    {
        if((d_4 <= i32(1)))
        {
        }
        else
        {
            break;
        }
        var _S20 : u32 = u32(clamp(_S19 + d_4, i32(0), i32(23)));
        var u_1 : u32 = _S20 / u32(3);
        var tr_1 : u32 = _S20 - u_1 * u32(3);
        var m_1 : u32 = (((u_1 << (u32(1)))) | (a_2));
        var uq_1 : u32 = astc_unq48_0(tr_1, m_1);
        var e_1 : u32;
        if((uq_1 > x_1))
        {
            e_1 = uq_1 - x_1;
        }
        else
        {
            e_1 = x_1 - uq_1;
        }
        if((e_1 < bestErr_1))
        {
            bestErr_1 = e_1;
            bestT_1 = tr_1;
            bestM_1 = m_1;
            bestU_1 = uq_1;
        }
        d_4 = d_4 + i32(1);
    }
    return vec3<u32>(bestT_1, bestM_1, bestU_1);
}

fn astc_encode_rgba_4b_48_0( px_4 : ptr<function, array<vec4<f32>, i32(16)>>,  ep0_3 : vec4<f32>,  ep1_3 : vec4<f32>,  chW_4 : vec4<f32>) -> AstcCand_0
{
    var qr0_4 : vec3<u32> = astc_quant48_0(ep0_3.x);
    var qr1_4 : vec3<u32> = astc_quant48_0(ep1_3.x);
    var qg0_4 : vec3<u32> = astc_quant48_0(ep0_3.y);
    var qg1_4 : vec3<u32> = astc_quant48_0(ep1_3.y);
    var qb0_4 : vec3<u32> = astc_quant48_0(ep0_3.z);
    var qb1_4 : vec3<u32> = astc_quant48_0(ep1_3.z);
    var qa0_2 : vec3<u32> = astc_quant48_0(ep0_3.w);
    var qa1_2 : vec3<u32> = astc_quant48_0(ep1_3.w);
    var qr0_5 : vec3<u32>;
    var qg0_5 : vec3<u32>;
    var qb0_5 : vec3<u32>;
    var qa0_3 : vec3<u32>;
    var qr1_5 : vec3<u32>;
    var qg1_5 : vec3<u32>;
    var qb1_5 : vec3<u32>;
    var qa1_3 : vec3<u32>;
    if(((qr0_4.z + qg0_4.z + qb0_4.z) > (qr1_4.z + qg1_4.z + qb1_4.z)))
    {
        qr0_5 = qr1_4;
        qg0_5 = qg1_4;
        qb0_5 = qb1_4;
        qa0_3 = qa1_2;
        qr1_5 = qr0_4;
        qg1_5 = qg0_4;
        qb1_5 = qb0_4;
        qa1_3 = qa0_2;
    }
    else
    {
        qr0_5 = qr0_4;
        qg0_5 = qg0_4;
        qb0_5 = qb0_4;
        qa0_3 = qa0_2;
        qr1_5 = qr1_4;
        qg1_5 = qg1_4;
        qb1_5 = qb1_4;
        qa1_3 = qa1_2;
    }
    var c0_2 : vec4<f32> = vec4<f32>(f32(qr0_5.z), f32(qg0_5.z), f32(qb0_5.z), f32(qa0_3.z));
    var c1_2 : vec4<f32> = vec4<f32>(f32(qr1_5.z), f32(qg1_5.z), f32(qb1_5.z), f32(qa1_3.z));
    var dSpan_3 : vec4<f32> = (c1_2 - c0_2) * chW_4;
    var dLen2_3 : f32 = dot(dSpan_3, dSpan_3);
    var _S21 : f32;
    if((dLen2_3 > 9.99999997475242708e-07f))
    {
        _S21 = 1.0f / dLen2_3;
    }
    else
    {
        _S21 = 0.0f;
    }
    var i_4 : u32 = u32(0);
    var err_3 : f32 = 0.0f;
    var ws0_3 : u32 = u32(0);
    var ws1_3 : u32 = u32(0);
    loop
    {
        if((i_4 < u32(16)))
        {
        }
        else
        {
            break;
        }
        var q_4 : u32 = u32(clamp(round(clamp(dot(((*px_4)[i_4] - c0_2) * chW_4, dSpan_3) * _S21, 0.0f, 1.0f) * 15.0f), 0.0f, 15.0f));
        var w_4 : f32 = astc_w4_0(q_4);
        var diff_2 : vec4<f32> = ((*px_4)[i_4] - floor((c0_2 * vec4<f32>((64.0f - w_4)) + c1_2 * vec4<f32>(w_4) + vec4<f32>(32.0f)) * vec4<f32>(0.015625f))) * chW_4;
        var err_4 : f32 = err_3 + dot(diff_2, diff_2);
        if((i_4 < u32(8)))
        {
            ws0_3 = (ws0_3 | (((q_4 << ((i_4 * u32(4)))))));
        }
        else
        {
            ws1_3 = (ws1_3 | (((q_4 << (((i_4 - u32(8)) * u32(4)))))));
        }
        i_4 = i_4 + u32(1);
        err_3 = err_4;
    }
    var blk_4 : vec4<u32> = vec4<u32>(u32(98882), u32(0), u32(0), u32(0));
    astc_pack_bise8_0(&(blk_4), u32(4), qr0_5.x, qr0_5.y, qr1_5.x, qr1_5.y, qg0_5.x, qg0_5.y, qg1_5.x, qg1_5.y, qb0_5.x, qb0_5.y, qb1_5.x, qb1_5.y, qa0_3.x, qa0_3.y, qa1_3.x, qa1_3.y);
    blk_4[i32(3)] = ((blk_4[i32(3)]) | ((reverseBits(ws0_3))));
    blk_4[i32(2)] = ((blk_4[i32(2)]) | ((reverseBits(ws1_3))));
    var outC_2 : AstcCand_0;
    outC_2.bits_0 = blk_4;
    outC_2.err_0 = err_3;
    return outC_2;
}

fn astc_set_ch_0( v_1 : vec4<f32>,  ch_0 : u32,  val_2 : f32) -> vec4<f32>
{
    if(ch_0 == u32(0))
    {
        return vec4<f32>(val_2, v_1.y, v_1.z, v_1.w);
    }
    if(ch_0 == u32(1))
    {
        return vec4<f32>(v_1.x, val_2, v_1.z, v_1.w);
    }
    if(ch_0 == u32(2))
    {
        return vec4<f32>(v_1.x, v_1.y, val_2, v_1.w);
    }
    return vec4<f32>(v_1.x, v_1.y, v_1.z, val_2);
}

fn astc_pick_ch_0( v_2 : vec4<f32>,  ch_1 : u32) -> f32
{
    if(ch_1 == u32(0))
    {
        return v_2.x;
    }
    if(ch_1 == u32(1))
    {
        return v_2.y;
    }
    if(ch_1 == u32(2))
    {
        return v_2.z;
    }
    return v_2.w;
}

fn astc_w2_0( q_5 : u32) -> f32
{
    switch(q_5)
    {
    case u32(0):
        {
            return 0.0f;
        }
    case u32(1):
        {
            return 21.0f;
        }
    case u32(2):
        {
            return 43.0f;
        }
    default :
        {
            return 64.0f;
        }
    }
}

fn astc_encode_dual_2b_48_0( px_5 : ptr<function, array<vec4<f32>, i32(16)>>,  ccs_0 : u32,  chW_5 : vec4<f32>) -> AstcCand_0
{
    var acc_2 : vec4<f32>;
    var p0W_0 : vec4<f32> = astc_set_ch_0(chW_5, ccs_0, 0.0f);
    const _S22 : vec4<f32> = vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f);
    var sMin_0 : f32 = 255.0f;
    var sMax_0 : f32 = 0.0f;
    var i_5 : u32 = u32(0);
    var mu_3 : vec4<f32> = _S22;
    loop
    {
        if((i_5 < u32(16)))
        {
        }
        else
        {
            break;
        }
        var s_0 : f32 = astc_pick_ch_0((*px_5)[i_5], ccs_0);
        var _S23 : f32 = min(sMin_0, s_0);
        var _S24 : f32 = max(sMax_0, s_0);
        var mu_4 : vec4<f32> = mu_3 + (*px_5)[i_5];
        var _S25 : u32 = i_5 + u32(1);
        sMin_0 = _S23;
        sMax_0 = _S24;
        i_5 = _S25;
        mu_3 = mu_4;
    }
    var mu_5 : vec4<f32> = mu_3 * vec4<f32>(0.0625f);
    var dSeedLen2_1 : f32 = 0.0f;
    var dSeed_1 : vec4<f32> = _S22;
    i_5 = u32(0);
    loop
    {
        if((i_5 < u32(16)))
        {
        }
        else
        {
            break;
        }
        var d_5 : vec4<f32> = ((*px_5)[i_5] - mu_5) * p0W_0;
        var dl2_1 : f32 = dot(d_5, d_5);
        if((dl2_1 > dSeedLen2_1))
        {
            dSeedLen2_1 = dl2_1;
            dSeed_1 = d_5;
        }
        i_5 = i_5 + u32(1);
    }
    var dir_2 : vec4<f32>;
    if((dSeedLen2_1 > 9.99999997475242708e-07f))
    {
        dir_2 = dSeed_1 * vec4<f32>(inverseSqrt(dSeedLen2_1));
    }
    else
    {
        dir_2 = normalize(astc_set_ch_0(vec4<f32>(1.0f, 1.0f, 1.0f, 1.0f), ccs_0, 0.0f));
    }
    var dir_3 : vec4<f32> = dir_2;
    var it_1 : u32 = u32(0);
    loop
    {
        if((it_1 < u32(2)))
        {
        }
        else
        {
            break;
        }
        i_5 = u32(0);
        acc_2 = _S22;
        loop
        {
            if((i_5 < u32(16)))
            {
            }
            else
            {
                break;
            }
            var d_6 : vec4<f32> = ((*px_5)[i_5] - mu_5) * p0W_0;
            var acc_3 : vec4<f32> = acc_2 + d_6 * vec4<f32>(dot(d_6, dir_3));
            i_5 = i_5 + u32(1);
            acc_2 = acc_3;
        }
        var l2_1 : f32 = dot(acc_2, acc_2);
        if((l2_1 > 9.99999997475242708e-07f))
        {
            dir_3 = acc_2 * vec4<f32>(inverseSqrt(l2_1));
        }
        else
        {
            dir_3 = dir_2;
        }
        it_1 = it_1 + u32(1);
    }
    var tMin_1 : f32 = 1.0e+09f;
    var tMax_1 : f32 = -1.0e+09f;
    i_5 = u32(0);
    loop
    {
        if((i_5 < u32(16)))
        {
        }
        else
        {
            break;
        }
        var t_1 : f32 = dot(((*px_5)[i_5] - mu_5) * p0W_0, dir_3);
        var _S26 : f32 = min(tMin_1, t_1);
        var _S27 : f32 = max(tMax_1, t_1);
        var _S28 : u32 = i_5 + u32(1);
        tMin_1 = _S26;
        tMax_1 = _S27;
        i_5 = _S28;
    }
    var invW_1 : vec4<f32> = vec4<f32>(1.0f, 1.0f, 1.0f, 1.0f) / max(p0W_0, vec4<f32>(9.9999997473787516e-05f, 9.9999997473787516e-05f, 9.9999997473787516e-05f, 9.9999997473787516e-05f));
    const _S29 : vec4<f32> = vec4<f32>(255.0f, 255.0f, 255.0f, 255.0f);
    var ep0_4 : vec4<f32> = clamp(mu_5 + dir_3 * vec4<f32>(tMin_1) * invW_1, _S22, _S29);
    var ep1_4 : vec4<f32> = clamp(mu_5 + dir_3 * vec4<f32>(tMax_1) * invW_1, _S22, _S29);
    var dRef_0 : vec4<f32> = (ep1_4 - ep0_4) * p0W_0;
    var dRef2_0 : f32 = dot(dRef_0, dRef_0);
    var err_5 : f32;
    var ep0_5 : vec4<f32>;
    var ep1_5 : vec4<f32>;
    if((dRef2_0 > 9.9999997473787516e-05f))
    {
        var _S30 : f32 = 1.0f / dRef2_0;
        i_5 = u32(0);
        err_5 = 0.0f;
        var a01_2 : f32 = 0.0f;
        var a11_2 : f32 = 0.0f;
        acc_2 = _S22;
        var b1_2 : vec4<f32> = _S22;
        loop
        {
            if((i_5 < u32(16)))
            {
            }
            else
            {
                break;
            }
            var w1_1 : f32 = astc_w2_0(u32(clamp(round(clamp(dot(((*px_5)[i_5] - ep0_4) * p0W_0, dRef_0) * _S30, 0.0f, 1.0f) * 3.0f), 0.0f, 3.0f))) * 0.015625f;
            var w0_1 : f32 = 1.0f - w1_1;
            var a00_2 : f32 = err_5 + w0_1 * w0_1;
            var a01_3 : f32 = a01_2 + w0_1 * w1_1;
            var a11_3 : f32 = a11_2 + w1_1 * w1_1;
            var b0_1 : vec4<f32> = acc_2 + (*px_5)[i_5] * vec4<f32>(w0_1);
            var b1_3 : vec4<f32> = b1_2 + (*px_5)[i_5] * vec4<f32>(w1_1);
            i_5 = i_5 + u32(1);
            err_5 = a00_2;
            a01_2 = a01_3;
            a11_2 = a11_3;
            acc_2 = b0_1;
            b1_2 = b1_3;
        }
        var det_1 : f32 = err_5 * a11_2 - a01_2 * a01_2;
        if((det_1 > 9.9999997473787516e-05f))
        {
            var _S31 : vec4<f32> = vec4<f32>((1.0f / det_1));
            var _S32 : vec4<f32> = clamp((b1_2 * vec4<f32>(err_5) - acc_2 * vec4<f32>(a01_2)) * _S31, _S22, _S29);
            ep0_5 = clamp((acc_2 * vec4<f32>(a11_2) - b1_2 * vec4<f32>(a01_2)) * _S31, _S22, _S29);
            ep1_5 = _S32;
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
    var ep0_6 : vec4<f32> = astc_set_ch_0(ep0_5, ccs_0, sMin_0);
    var ep1_6 : vec4<f32> = astc_set_ch_0(ep1_5, ccs_0, sMax_0);
    var qr0_6 : vec3<u32> = astc_quant48_0(ep0_6.x);
    var qr1_6 : vec3<u32> = astc_quant48_0(ep1_6.x);
    var qg0_6 : vec3<u32> = astc_quant48_0(ep0_6.y);
    var qg1_6 : vec3<u32> = astc_quant48_0(ep1_6.y);
    var qb0_6 : vec3<u32> = astc_quant48_0(ep0_6.z);
    var qb1_6 : vec3<u32> = astc_quant48_0(ep1_6.z);
    var qa0_4 : vec3<u32> = astc_quant48_0(ep0_6.w);
    var qa1_4 : vec3<u32> = astc_quant48_0(ep1_6.w);
    var qr0_7 : vec3<u32>;
    var qg0_7 : vec3<u32>;
    var qb0_7 : vec3<u32>;
    var qa0_5 : vec3<u32>;
    var qr1_7 : vec3<u32>;
    var qg1_7 : vec3<u32>;
    var qb1_7 : vec3<u32>;
    var qa1_5 : vec3<u32>;
    if(((qr0_6.z + qg0_6.z + qb0_6.z) > (qr1_6.z + qg1_6.z + qb1_6.z)))
    {
        qr0_7 = qr1_6;
        qg0_7 = qg1_6;
        qb0_7 = qb1_6;
        qa0_5 = qa1_4;
        qr1_7 = qr0_6;
        qg1_7 = qg0_6;
        qb1_7 = qb0_6;
        qa1_5 = qa0_4;
    }
    else
    {
        qr0_7 = qr0_6;
        qg0_7 = qg0_6;
        qb0_7 = qb0_6;
        qa0_5 = qa0_4;
        qr1_7 = qr1_6;
        qg1_7 = qg1_6;
        qb1_7 = qb1_6;
        qa1_5 = qa1_4;
    }
    var c0_3 : vec4<f32> = vec4<f32>(f32(qr0_7.z), f32(qg0_7.z), f32(qb0_7.z), f32(qa0_5.z));
    var c1_3 : vec4<f32> = vec4<f32>(f32(qr1_7.z), f32(qg1_7.z), f32(qb1_7.z), f32(qa1_5.z));
    var dSpan0_0 : vec4<f32> = (c1_3 - c0_3) * p0W_0;
    var dLen0_0 : f32 = dot(dSpan0_0, dSpan0_0);
    if((dLen0_0 > 9.99999997475242708e-07f))
    {
        sMin_0 = 1.0f / dLen0_0;
    }
    else
    {
        sMin_0 = 0.0f;
    }
    var s0_0 : f32 = astc_pick_ch_0(c0_3, ccs_0);
    var s1_0 : f32 = astc_pick_ch_0(c1_3, ccs_0);
    var _S33 : f32 = astc_pick_ch_0(chW_5, ccs_0);
    var sSpan_0 : f32 = s1_0 - s0_0;
    if(((abs(sSpan_0)) > 9.9999997473787516e-05f))
    {
        sMax_0 = 1.0f / sSpan_0;
    }
    else
    {
        sMax_0 = 0.0f;
    }
    i_5 = u32(0);
    err_5 = 0.0f;
    var ws0_4 : u32 = u32(0);
    var ws1_4 : u32 = u32(0);
    loop
    {
        if((i_5 < u32(16)))
        {
        }
        else
        {
            break;
        }
        var q0_0 : u32 = u32(clamp(round(clamp(dot(((*px_5)[i_5] - c0_3) * p0W_0, dSpan0_0) * sMin_0, 0.0f, 1.0f) * 3.0f), 0.0f, 3.0f));
        var w0_2 : f32 = astc_w2_0(q0_0);
        var diff0_0 : vec4<f32> = ((*px_5)[i_5] - floor((c0_3 * vec4<f32>((64.0f - w0_2)) + c1_3 * vec4<f32>(w0_2) + vec4<f32>(32.0f)) * vec4<f32>(0.015625f))) * p0W_0;
        var sv_0 : f32 = astc_pick_ch_0((*px_5)[i_5], ccs_0);
        var q1_0 : u32 = u32(clamp(round(clamp((sv_0 - s0_0) * sMax_0, 0.0f, 1.0f) * 3.0f), 0.0f, 3.0f));
        var w1_2 : f32 = astc_w2_0(q1_0);
        var ds_0 : f32 = (sv_0 - floor((s0_0 * (64.0f - w1_2) + s1_0 * w1_2 + 32.0f) * 0.015625f)) * _S33;
        var err_6 : f32 = err_5 + (dot(diff0_0, diff0_0) + ds_0 * ds_0);
        var pair4_0 : u32 = (q0_0 | (((q1_0 << (u32(2))))));
        if((i_5 < u32(8)))
        {
            ws0_4 = (ws0_4 | (((pair4_0 << ((i_5 * u32(4)))))));
        }
        else
        {
            ws1_4 = (ws1_4 | (((pair4_0 << (((i_5 - u32(8)) * u32(4)))))));
        }
        i_5 = i_5 + u32(1);
        err_5 = err_6;
    }
    var blk_5 : vec4<u32> = vec4<u32>(u32(99394), (((ccs_0 & (u32(3)))) << (u32(30))), u32(0), u32(0));
    astc_pack_bise8_0(&(blk_5), u32(4), qr0_7.x, qr0_7.y, qr1_7.x, qr1_7.y, qg0_7.x, qg0_7.y, qg1_7.x, qg1_7.y, qb0_7.x, qb0_7.y, qb1_7.x, qb1_7.y, qa0_5.x, qa0_5.y, qa1_5.x, qa1_5.y);
    blk_5[i32(3)] = ((blk_5[i32(3)]) | ((reverseBits(ws0_4))));
    blk_5[i32(2)] = ((blk_5[i32(2)]) | ((reverseBits(ws1_4))));
    var outC_3 : AstcCand_0;
    outC_3.bits_0 = blk_5;
    outC_3.err_0 = err_5;
    return outC_3;
}

fn astc_encode_block_0( px_6 : ptr<function, array<vec4<f32>, i32(16)>>,  chW_6 : vec4<f32>,  tryDualA_0 : bool,  tryDualB_0 : bool) -> vec4<u32>
{
    var best_0 : AstcCand_0 = astc_encode_void_extent_0(&((*px_6)), chW_6);
    if(((best_0.err_0) <= 9.9999997473787516e-05f))
    {
        return best_0.bits_0;
    }
    var minA_0 : f32 = 255.0f;
    var maxA_0 : f32 = 0.0f;
    var i_6 : u32 = u32(0);
    loop
    {
        if((i_6 < u32(16)))
        {
        }
        else
        {
            break;
        }
        var _S34 : f32 = min(minA_0, (*px_6)[i_6].w);
        var _S35 : f32 = max(maxA_0, (*px_6)[i_6].w);
        var _S36 : u32 = i_6 + u32(1);
        minA_0 = _S34;
        maxA_0 = _S35;
        i_6 = _S36;
    }
    var ep0_7 : vec4<f32>;
    var ep1_7 : vec4<f32>;
    astc_pca_endpoints4_0(&((*px_6)), chW_6, &(ep0_7), &(ep1_7));
    var resSq_2 : vec4<f32> = vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f);
    var _S37 : bool;
    if((minA_0 >= 254.5f))
    {
        _S37 = (maxA_0 >= 254.5f);
    }
    else
    {
        _S37 = false;
    }
    var best_1 : AstcCand_0;
    if(_S37)
    {
        var c1_4 : AstcCand_0 = astc_encode_rgb_4b_192_0(&((*px_6)), ep0_7, ep1_7, chW_6, &(resSq_2));
        if(((c1_4.err_0) < (best_0.err_0)))
        {
            best_1 = c1_4;
        }
        else
        {
            best_1 = best_0;
        }
    }
    else
    {
        var c2_0 : AstcCand_0 = astc_encode_rgba_3b_192_0(&((*px_6)), ep0_7, ep1_7, chW_6, &(resSq_2));
        if(((c2_0.err_0) < (best_0.err_0)))
        {
            best_1 = c2_0;
        }
        else
        {
            best_1 = best_0;
        }
        var c3_0 : AstcCand_0 = astc_encode_rgba_4b_48_0(&((*px_6)), ep0_7, ep1_7, chW_6);
        if(((c3_0.err_0) < (best_1.err_0)))
        {
            best_1 = c3_0;
        }
    }
    if(tryDualA_0)
    {
        _S37 = true;
    }
    else
    {
        _S37 = tryDualB_0;
    }
    if(_S37)
    {
        var ccs_1 : u32;
        if(tryDualB_0)
        {
            var bestR_0 : f32 = resSq_2.w;
            var bestR_1 : f32;
            if(((resSq_2.x) > bestR_0))
            {
                bestR_1 = resSq_2.x;
                ccs_1 = u32(0);
            }
            else
            {
                bestR_1 = bestR_0;
                ccs_1 = u32(3);
            }
            if(((resSq_2.y) > bestR_1))
            {
                bestR_1 = resSq_2.y;
                ccs_1 = u32(1);
            }
            if(((resSq_2.z) > bestR_1))
            {
                ccs_1 = u32(2);
            }
        }
        else
        {
            ccs_1 = u32(3);
        }
        var d_7 : AstcCand_0 = astc_encode_dual_2b_48_0(&((*px_6)), ccs_1, chW_6);
        if(((d_7.err_0) < (best_1.err_0)))
        {
            best_1 = d_7;
        }
    }
    return best_1.bits_0;
}

fn astc_sign_align_aniso_block_0( px_7 : ptr<function, array<vec4<f32>, i32(16)>>)
{
    var refV_0 : vec2<f32> = vec2<f32>((*px_7)[i32(0)].x * 0.0078431377187371254f - 1.0f, (*px_7)[i32(0)].y * 0.0078431377187371254f - 1.0f);
    var refV_1 : vec2<f32>;
    if(((dot(refV_0, refV_0)) < 9.9999997473787516e-05f))
    {
        refV_1 = vec2<f32>(1.0f, 0.0f);
    }
    else
    {
        refV_1 = refV_0;
    }
    var i_7 : u32 = u32(1);
    loop
    {
        if((i_7 < u32(16)))
        {
        }
        else
        {
            break;
        }
        var _S38 : u32 = i_7;
        if(((dot(vec2<f32>((*px_7)[_S38].x * 0.0078431377187371254f - 1.0f, (*px_7)[_S38].y * 0.0078431377187371254f - 1.0f), refV_1)) < 0.0f))
        {
            (*px_7)[_S38][i32(0)] = 255.0f - (*px_7)[_S38].x;
            (*px_7)[_S38][i32(1)] = 255.0f - (*px_7)[_S38].y;
        }
        i_7 = i_7 + u32(1);
    }
    return;
}

@compute
@workgroup_size(8, 8, 1)
fn cs_encode_astc_pair(@builtin(global_invocation_id) gid_0 : vec3<u32>)
{
    var srcW_0 : u32 = u_astc_0.dims_0.x;
    var srcH_0 : u32 = u_astc_0.dims_0.y;
    var _S39 : u32 = max(((srcH_0 + u32(3)) >> (u32(2))), u32(1));
    var _S40 : u32 = gid_0.x;
    var tex0DualA_0 : bool;
    if((_S40 >= (max(((srcW_0 + u32(3)) >> (u32(2))), u32(1)))))
    {
        tex0DualA_0 = true;
    }
    else
    {
        tex0DualA_0 = ((gid_0.y) >= _S39);
    }
    if(tex0DualA_0)
    {
        return;
    }
    var flags_0 : u32 = u_astc_0.dims_0.w;
    var skipTex0_0 : bool = ((flags_0 & (u32(4)))) != u32(0);
    var skipTex1_0 : bool = ((flags_0 & (u32(8)))) != u32(0);
    if(skipTex0_0)
    {
        tex0DualA_0 = skipTex1_0;
    }
    else
    {
        tex0DualA_0 = false;
    }
    if(tex0DualA_0)
    {
        return;
    }
    var _S41 : vec2<i32> = vec2<i32>(i32(srcW_0) - i32(1), i32(srcH_0) - i32(1));
    var _S42 : vec2<i32> = vec2<i32>(gid_0.xy * vec2<u32>(u32(4)));
    var outIdx_0 : u32 = gid_0.y * u_astc_0.dims_0.z + _S40;
    var uniW_0 : bool = ((flags_0 & (u32(16)))) != u32(0);
    var detailHybrid_0 : bool = ((flags_0 & (u32(512)))) != u32(0);
    var detailCompact_0 : bool = ((flags_0 & (u32(1024)))) != u32(0);
    var _S43 : bool = ((flags_0 & (u32(2048)))) != u32(0);
    var px_8 : array<vec4<f32>, i32(16)>;
    var dy_0 : u32;
    var dx_0 : u32;
    var wS_0 : vec4<f32>;
    if(!skipTex0_0)
    {
        if(detailHybrid_0)
        {
            dy_0 = u32(0);
            loop
            {
                if((dy_0 < u32(4)))
                {
                }
                else
                {
                    break;
                }
                dx_0 = u32(0);
                loop
                {
                    if((dx_0 < u32(4)))
                    {
                    }
                    else
                    {
                        break;
                    }
                    var _S44 : vec3<i32> = vec3<i32>(min(_S42 + vec2<i32>(i32(dx_0), i32(dy_0)), _S41), i32(0));
                    var n_0 : vec4<f32> = clamp((textureLoad((src1_0), ((_S44)).xy, ((_S44)).z)), vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f), vec4<f32>(1.0f, 1.0f, 1.0f, 1.0f));
                    px_8[dy_0 * u32(4) + dx_0] = round(vec4<f32>(n_0.x, n_0.y, 1.0f, 1.0f) * vec4<f32>(255.0f));
                    dx_0 = dx_0 + u32(1);
                }
                dy_0 = dy_0 + u32(1);
            }
            if(uniW_0)
            {
                wS_0 = vec4<f32>(1.0f, 1.0f, 1.0f, 1.0f);
            }
            else
            {
                wS_0 = vec4<f32>(2.4000000953674316f, 2.4000000953674316f, 0.5f, 0.5f);
            }
            var _S45 : vec4<u32> = astc_encode_block_0(&(px_8), wS_0, true, true);
            astcOut0_0[outIdx_0] = _S45;
        }
        else
        {
            dy_0 = u32(0);
            loop
            {
                if((dy_0 < u32(4)))
                {
                }
                else
                {
                    break;
                }
                dx_0 = u32(0);
                loop
                {
                    if((dx_0 < u32(4)))
                    {
                    }
                    else
                    {
                        break;
                    }
                    var _S46 : vec3<i32> = vec3<i32>(min(_S42 + vec2<i32>(i32(dx_0), i32(dy_0)), _S41), i32(0));
                    px_8[dy_0 * u32(4) + dx_0] = round(clamp((textureLoad((src0_0), ((_S46)).xy, ((_S46)).z)), vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f), vec4<f32>(1.0f, 1.0f, 1.0f, 1.0f)) * vec4<f32>(255.0f));
                    dx_0 = dx_0 + u32(1);
                }
                dy_0 = dy_0 + u32(1);
            }
            if(((flags_0 & (u32(128)))) != u32(0))
            {
                astc_sign_align_aniso_block_0(&(px_8));
            }
            var _S47 : bool = ((flags_0 & (u32(32)))) != u32(0);
            if(_S47)
            {
                tex0DualA_0 = true;
            }
            else
            {
                tex0DualA_0 = ((flags_0 & (u32(4096)))) != u32(0);
            }
            if(tex0DualA_0)
            {
                tex0DualA_0 = true;
            }
            else
            {
                tex0DualA_0 = !uniW_0;
            }
            if(uniW_0)
            {
                wS_0 = vec4<f32>(1.0f, 1.0f, 1.0f, 1.0f);
            }
            else
            {
                if(_S47)
                {
                    wS_0 = vec4<f32>(1.0f, 1.25f, 0.85000002384185791f, 2.2000000476837158f);
                }
                else
                {
                    wS_0 = vec4<f32>(1.0f, 1.25f, 0.85000002384185791f, 1.1499999761581421f);
                }
            }
            var _S48 : vec4<u32> = astc_encode_block_0(&(px_8), wS_0, tex0DualA_0, false);
            astcOut0_0[outIdx_0] = _S48;
        }
    }
    if(!skipTex1_0)
    {
        if(detailHybrid_0)
        {
            dy_0 = u32(0);
            loop
            {
                if((dy_0 < u32(4)))
                {
                }
                else
                {
                    break;
                }
                dx_0 = u32(0);
                loop
                {
                    if((dx_0 < u32(4)))
                    {
                    }
                    else
                    {
                        break;
                    }
                    var _S49 : vec3<i32> = vec3<i32>(min(_S42 + vec2<i32>(i32(dx_0), i32(dy_0)), _S41), i32(0));
                    const _S50 : vec4<f32> = vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f);
                    const _S51 : vec4<f32> = vec4<f32>(1.0f, 1.0f, 1.0f, 1.0f);
                    var a_3 : vec4<f32> = clamp((textureLoad((src0_0), ((_S49)).xy, ((_S49)).z)), _S50, _S51);
                    var n_1 : vec4<f32> = clamp((textureLoad((src1_0), ((_S49)).xy, ((_S49)).z)), _S50, _S51);
                    px_8[dy_0 * u32(4) + dx_0] = round(vec4<f32>(a_3.w, n_1.z, n_1.w, dot(a_3.xyz, vec3<f32>(0.29899999499320984f, 0.58700001239776611f, 0.11400000005960464f))) * vec4<f32>(255.0f));
                    dx_0 = dx_0 + u32(1);
                }
                dy_0 = dy_0 + u32(1);
            }
            if(uniW_0)
            {
                wS_0 = vec4<f32>(1.0f, 1.0f, 1.0f, 1.0f);
            }
            else
            {
                wS_0 = vec4<f32>(2.2000000476837158f, 1.1499999761581421f, 1.1499999761581421f, 0.89999997615814209f);
            }
            var _S52 : vec4<u32> = astc_encode_block_0(&(px_8), wS_0, true, true);
            astcOut1_0[outIdx_0] = _S52;
        }
        else
        {
            if(detailCompact_0)
            {
                dy_0 = u32(0);
                loop
                {
                    if((dy_0 < u32(4)))
                    {
                    }
                    else
                    {
                        break;
                    }
                    dx_0 = u32(0);
                    loop
                    {
                        if((dx_0 < u32(4)))
                        {
                        }
                        else
                        {
                            break;
                        }
                        var _S53 : vec3<i32> = vec3<i32>(min(_S42 + vec2<i32>(i32(dx_0), i32(dy_0)), _S41), i32(0));
                        const _S54 : vec4<f32> = vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f);
                        const _S55 : vec4<f32> = vec4<f32>(1.0f, 1.0f, 1.0f, 1.0f);
                        var a_4 : vec4<f32> = clamp((textureLoad((src0_0), ((_S53)).xy, ((_S53)).z)), _S54, _S55);
                        var n_2 : vec4<f32> = clamp((textureLoad((src1_0), ((_S53)).xy, ((_S53)).z)), _S54, _S55);
                        var alphaCh_0 : f32;
                        if(_S43)
                        {
                            alphaCh_0 = n_2.z;
                        }
                        else
                        {
                            alphaCh_0 = n_2.w;
                        }
                        px_8[dy_0 * u32(4) + dx_0] = round(vec4<f32>(n_2.x, n_2.y, a_4.w, alphaCh_0) * vec4<f32>(255.0f));
                        dx_0 = dx_0 + u32(1);
                    }
                    dy_0 = dy_0 + u32(1);
                }
                if(uniW_0)
                {
                    wS_0 = vec4<f32>(1.0f, 1.0f, 1.0f, 1.0f);
                }
                else
                {
                    wS_0 = vec4<f32>(2.4000000953674316f, 2.4000000953674316f, 1.3999999761581421f, 0.89999997615814209f);
                }
                var _S56 : vec4<u32> = astc_encode_block_0(&(px_8), wS_0, true, true);
                astcOut1_0[outIdx_0] = _S56;
            }
            else
            {
                dy_0 = u32(0);
                loop
                {
                    if((dy_0 < u32(4)))
                    {
                    }
                    else
                    {
                        break;
                    }
                    dx_0 = u32(0);
                    loop
                    {
                        if((dx_0 < u32(4)))
                        {
                        }
                        else
                        {
                            break;
                        }
                        var _S57 : vec3<i32> = vec3<i32>(min(_S42 + vec2<i32>(i32(dx_0), i32(dy_0)), _S41), i32(0));
                        px_8[dy_0 * u32(4) + dx_0] = round(clamp((textureLoad((src1_0), ((_S57)).xy, ((_S57)).z)), vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f), vec4<f32>(1.0f, 1.0f, 1.0f, 1.0f)) * vec4<f32>(255.0f));
                        dx_0 = dx_0 + u32(1);
                    }
                    dy_0 = dy_0 + u32(1);
                }
                if(((flags_0 & (u32(64)))) != u32(0))
                {
                    astc_sign_align_aniso_block_0(&(px_8));
                }
                var dual1_0 : bool = ((flags_0 & (u32(1)))) != u32(0);
                if(uniW_0)
                {
                    wS_0 = vec4<f32>(1.0f, 1.0f, 1.0f, 1.0f);
                }
                else
                {
                    wS_0 = vec4<f32>(1.4500000476837158f, 1.4500000476837158f, 1.0f, 0.85000002384185791f);
                }
                var _S58 : vec4<u32> = astc_encode_block_0(&(px_8), wS_0, dual1_0, dual1_0);
                astcOut1_0[outIdx_0] = _S58;
            }
        }
    }
    return;
}

