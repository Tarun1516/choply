#include <immintrin.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

static const uint32_t K[64] = {
0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2};

static void scalar_block(uint32_t st[8], const uint8_t blk[64]) {
    uint32_t w[64];
    for (int i = 0; i < 16; i++) w[i] = (uint32_t)blk[4*i]<<24 | blk[4*i+1]<<16 | blk[4*i+2]<<8 | blk[4*i+3];
    for (int i = 16; i < 64; i++) {
        uint32_t s0 = (w[i-15] >> 7 | w[i-15] << 25) ^ (w[i-15] >> 18 | w[i-15] << 14) ^ (w[i-15] >> 3);
        uint32_t s1 = (w[i-2] >> 17 | w[i-2] << 15) ^ (w[i-2] >> 19 | w[i-2] << 13) ^ (w[i-2] >> 10);
        w[i] = w[i-16] + s0 + w[i-7] + s1;
    }
    uint32_t a=st[0],b=st[1],c=st[2],d=st[3],e=st[4],f=st[5],g=st[6],h=st[7];
    for (int i = 0; i < 64; i++) {
        uint32_t S1 = (e >> 6 | e << 26) ^ (e >> 11 | e << 21) ^ (e >> 25 | e << 7);
        uint32_t ch = (e & f) ^ (~e & g);
        uint32_t t1 = h + S1 + ch + K[i] + w[i];
        uint32_t S0 = (a >> 2 | a << 30) ^ (a >> 13 | a << 19) ^ (a >> 22 | a << 10);
        uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
        uint32_t t2 = S0 + maj;
        h=g; g=f; f=e; e=d+t1; d=c; c=b; b=a; a=t1+t2;
    }
    st[0]+=a; st[1]+=b; st[2]+=c; st[3]+=d; st[4]+=e; st[5]+=f; st[6]+=g; st[7]+=h;
}

static void load_state(uint32_t st[8], __m128i *abef, __m128i *cdgh) {
    __m128i abcd = _mm_loadu_si128((const __m128i*)&st[0]);
    __m128i efgh = _mm_loadu_si128((const __m128i*)&st[4]);
    __m128i cdab = _mm_shuffle_epi32(abcd, 0xB1);
    __m128i hgfe = _mm_shuffle_epi32(efgh, 0x1B);
    *abef = _mm_alignr_epi8(cdab, hgfe, 8);
    *cdgh = _mm_blend_epi16(hgfe, cdab, 0xF0);
}

static void store_state(uint32_t st[8], __m128i abef, __m128i cdgh) {
    __m128i feba = _mm_shuffle_epi32(abef, 0x1B);
    __m128i dchg = _mm_shuffle_epi32(cdgh, 0xB1);
    _mm_storeu_si128((__m128i*)&st[0], _mm_blend_epi16(feba, dchg, 0xF0));
    _mm_storeu_si128((__m128i*)&st[4], _mm_alignr_epi8(dchg, feba, 8));
}

/* my loop structure */
static void loop_block(uint32_t st[8], const uint8_t blk[64]) {
    const __m128i MASK = _mm_set_epi64x(0x0C0D0E0F08090A0BULL, 0x0405060700010203ULL);
    __m128i abef, cdgh;
    load_state(st, &abef, &cdgh);
    __m128i save_abef = abef, save_cdgh = cdgh;
    __m128i msg[4];
    for (int i = 0; i < 4; i++)
        msg[i] = _mm_shuffle_epi8(_mm_loadu_si128((const __m128i*)(blk + 16*i)), MASK);
    for (int g = 0; g < 4; g++) {
        int cur = g % 4;
        __m128i wk = _mm_add_epi32(msg[cur], _mm_loadu_si128((const __m128i*)&K[4*g]));
        cdgh = _mm_sha256rnds2_epu32(cdgh, abef, wk);
        if (g == 3) {
            __m128i aligned = _mm_alignr_epi8(msg[3], msg[2], 4);
            msg[0] = _mm_sha256msg2_epu32(_mm_add_epi32(msg[0], aligned), msg[3]);
        }
        wk = _mm_shuffle_epi32(wk, 0x0E);
        abef = _mm_sha256rnds2_epu32(abef, cdgh, wk);
        if (g == 1) msg[0] = _mm_sha256msg1_epu32(msg[0], msg[1]);
        if (g == 2) msg[1] = _mm_sha256msg1_epu32(msg[1], msg[2]);
        if (g == 3) msg[2] = _mm_sha256msg1_epu32(msg[2], msg[3]);
    }
    for (int g = 4; g < 16; g++) {
        int cur = g % 4, next = (g+1) % 4, prev = (g+3) % 4;
        __m128i wk = _mm_add_epi32(msg[cur], _mm_loadu_si128((const __m128i*)&K[4*g]));
        cdgh = _mm_sha256rnds2_epu32(cdgh, abef, wk);
        if (g <= 14) {
            __m128i aligned = _mm_alignr_epi8(msg[cur], msg[prev], 4);
            msg[next] = _mm_sha256msg2_epu32(_mm_add_epi32(msg[next], aligned), msg[cur]);
        }
        wk = _mm_shuffle_epi32(wk, 0x0E);
        abef = _mm_sha256rnds2_epu32(abef, cdgh, wk);
        if (g <= 12) msg[prev] = _mm_sha256msg1_epu32(msg[prev], msg[cur]);
    }
    abef = _mm_add_epi32(abef, save_abef);
    cdgh = _mm_add_epi32(cdgh, save_cdgh);
    store_state(st, abef, cdgh);
}

int main(void) {
    uint8_t blk[64]; memset(blk, 0, 64); blk[0] = 0x80;
    uint32_t s1[8] = {0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19};
    uint32_t s2[8]; memcpy(s2, s1, sizeof s1);
    scalar_block(s1, blk);
    loop_block(s2, blk);
    printf("scalar: ");
    for (int i = 0; i < 8; i++) printf("%08x ", s1[i]);
    printf("\nloop:   ");
    for (int i = 0; i < 8; i++) printf("%08x ", s2[i]);
    printf("\n%s\n", memcmp(s1, s2, sizeof s1) ? "MISMATCH" : "MATCH");
    return 0;
}
