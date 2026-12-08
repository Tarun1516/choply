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

static void load_state(const uint32_t st[8], __m128i *abef, __m128i *cdgh) {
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

int main(void) {
    uint32_t st[8] = {0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19};
    // scalar 4 rounds over W0=0x80000000 (rest 0)
    uint32_t a=st[0],b=st[1],c=st[2],d=st[3],e=st[4],f=st[5],g=st[6],h=st[7];
    uint32_t w[4] = {0x80000000u,0,0,0};
    for (int i = 0; i < 4; i++) {
        uint32_t S1 = (e>>6|e<<26) ^ (e>>11|e<<21) ^ (e>>25|e<<7);
        uint32_t ch = (e&f) ^ (~e&g);
        uint32_t t1 = h + S1 + ch + K[i] + w[i];
        uint32_t S0 = (a>>2|a<<30) ^ (a>>13|a<<19) ^ (a>>22|a<<10);
        uint32_t maj = (a&b)^(a&c)^(b&c);
        uint32_t t2 = S0 + maj;
        h=g;g=f;f=e;e=d+t1;d=c;c=b;b=a;a=t1+t2;
    }
    printf("scalar 4: %08x %08x %08x %08x | %08x %08x %08x %08x\n",a,b,c,d,e,f,g,h);

    __m128i abef, cdgh;
    load_state(st, &abef, &cdgh);
    uint32_t v[8];
    _mm_storeu_si128((__m128i*)&v[0], abef); _mm_storeu_si128((__m128i*)&v[4], cdgh);
    printf("lanes abef: %08x %08x %08x %08x | cdgh: %08x %08x %08x %08x\n", v[0],v[1],v[2],v[3],v[4],v[5],v[6],v[7]);

    __m128i wk = _mm_set_epi32(w[3]+K[3], w[2]+K[2], w[1]+K[1], w[0]+K[0]);
    __m128i v2[4]; _mm_storeu_si128((__m128i*)v2, wk);
    printf("wk lanes:   %08x %08x %08x %08x\n", v2[0], v2[1], v2[2], v2[3]);

    cdgh = _mm_sha256rnds2_epu32(cdgh, abef, wk);
    wk = _mm_shuffle_epi32(wk, 0x0E);
    abef = _mm_sha256rnds2_epu32(abef, cdgh, wk);

    uint32_t o[8];
    _mm_storeu_si128((__m128i*)&o[0], abef); _mm_storeu_si128((__m128i*)&o[4], cdgh);
    printf("after 4  : abef %08x %08x %08x %08x | cdgh %08x %08x %08x %08x\n", o[0],o[1],o[2],o[3],o[4],o[5],o[6],o[7]);
    return 0;
}
