#include <immintrin.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
static void widx(const __m128i v, uint32_t out[4]) { _mm_storeu_si128((__m128i*)out, v); }
int main(void) {
    const __m128i MASK = _mm_set_epi64x(0x0C0D0E0F08090A0BULL, 0x0405060700010203ULL);
    uint8_t blk[64]; memset(blk, 0, 64); blk[0] = 0x80;
    // scalar schedule for this block
    uint32_t w[64];
    for (int i = 0; i < 16; i++) w[i] = (uint32_t)blk[4*i]<<24 | blk[4*i+1]<<16 | blk[4*i+2]<<8 | blk[4*i+3];
    for (int i = 16; i < 64; i++) {
        uint32_t s0 = (w[i-15]>>7|w[i-15]<<25) ^ (w[i-15]>>18|w[i-15]<<14) ^ (w[i-15]>>3);
        uint32_t s1 = (w[i-2]>>17|w[i-2]<<15) ^ (w[i-2]>>19|w[i-2]<<13) ^ (w[i-2]>>10);
        w[i] = w[i-16] + s0 + w[i-7] + s1;
    }
    __m128i msg[4];
    for (int i = 0; i < 4; i++)
        msg[i] = _mm_shuffle_epi8(_mm_loadu_si128((const __m128i*)(blk + 16*i)), MASK);
    uint32_t got[4];
    for (int i = 0; i < 4; i++) { widx(msg[i], got); printf("load g%d: %08x %08x %08x %08x   scalar w%d..: %08x %08x %08x %08x\n",
        i, got[0],got[1],got[2],got[3], 4*i, w[4*i],w[4*i+1],w[4*i+2],w[4*i+3]); }

    // groups 0..3 (no rounds here, just the schedule)
    msg[0] = _mm_sha256msg1_epu32(msg[0], msg[1]);
    msg[1] = _mm_sha256msg1_epu32(msg[1], msg[2]);
    msg[2] = _mm_sha256msg1_epu32(msg[2], msg[3]);
    for (int i = 0; i < 4; i++) { widx(msg[i], got); printf("msg1 g%d: partial for g%d = %08x %08x %08x %08x\n", i, i+4, got[0],got[1],got[2],got[3]); }
    // complete group 4 (W16..19)
    {
        __m128i aligned = _mm_alignr_epi8(msg[3], msg[2], 4);
        widx(aligned, got); printf("alignr(g3,g2,4): %08x %08x %08x %08x  (want W9..W12 = %08x %08x %08x %08x)\n",
            got[0],got[1],got[2],got[3], w[9],w[10],w[11],w[12]);
        msg[0] = _mm_sha256msg2_epu32(_mm_add_epi32(msg[0], aligned), msg[3]);
        widx(msg[0], got); printf("msg2 -> g4: %08x %08x %08x %08x   want W16..19: %08x %08x %08x %08x\n",
            got[0],got[1],got[2],got[3], w[16],w[17],w[18],w[19]);
    }
    return 0;
}
