#include <immintrin.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
int main(void) {
    const __m128i MASK = _mm_set_epi64x(0x0C0D0E0F08090A0BULL, 0x0405060700010203ULL);
    uint8_t blk[64]; memset(blk, 0, 64); blk[0] = 0x80;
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
    int bad = 0;
    for (int g = 0; g < 16; g++) {
        int cur = g % 4, next = (g+1) % 4, prev = (g+3) % 4;
        _mm_storeu_si128((__m128i*)got, msg[cur]);
        int ok = !memcmp(got, &w[4*g], 16);
        if (!ok) { bad++; printf("g%-2d MISMATCH got %08x %08x %08x %08x  want %08x %08x %08x %08x\n",
            g, got[0],got[1],got[2],got[3], w[4*g],w[4*g+1],w[4*g+2],w[4*g+3]); }
        if (g == 1) msg[0] = _mm_sha256msg1_epu32(msg[0], msg[1]);
        if (g == 2) msg[1] = _mm_sha256msg1_epu32(msg[1], msg[2]);
        if (g == 3) {
            __m128i aligned = _mm_alignr_epi8(msg[3], msg[2], 4);
            msg[0] = _mm_sha256msg2_epu32(_mm_add_epi32(msg[0], aligned), msg[3]);
            msg[2] = _mm_sha256msg1_epu32(msg[2], msg[3]);
        }
        if (g >= 4 && g <= 14) {
            __m128i aligned = _mm_alignr_epi8(msg[cur], msg[prev], 4);
            msg[next] = _mm_sha256msg2_epu32(_mm_add_epi32(msg[next], aligned), msg[cur]);
        }
        if (g >= 4 && g <= 12) msg[prev] = _mm_sha256msg1_epu32(msg[prev], msg[cur]);
    }
    printf("%s (%d bad groups)\n", bad ? "SCHEDULE MISMATCH" : "schedule ok", bad);
    return 0;
}
