// Pin down sha256rnds2 operand order and lane layout with a 4-round, single-lane experiment.
#include <immintrin.h>
#include <stdint.h>
#include <stdio.h>

static const uint32_t IV[8] = {
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19};
static const uint32_t K[4] = {0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5};

static const uint32_t W0 = 0x80000000, W1 = 0, W2 = 0, W3 = 0;

int main(void) {
    // --- scalar 4 rounds ---
    uint32_t a = IV[0], b = IV[1], c = IV[2], d = IV[3], e = IV[4], f = IV[5], g = IV[6], h = IV[7];
    uint32_t w[4] = {W0, W1, W2, W3};
    for (int i = 0; i < 4; i++) {
        uint32_t s1 = (e >> 6 | e << 26) ^ (e >> 11 | e << 21) ^ (e >> 25 | e << 7);
        uint32_t ch = (e & f) ^ (~e & g);
        uint32_t t1 = h + s1 + ch + K[i] + w[i];
        uint32_t s0 = (a >> 2 | a << 30) ^ (a >> 13 | a << 19) ^ (a >> 22 | a << 10);
        uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
        uint32_t t2 = s0 + maj;
        h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2;
    }
    printf("scalar:  %08x %08x %08x %08x %08x %08x %08x %08x\n", a, b, c, d, e, f, g, h);

    // --- SHA-NI 4 rounds, using the layout: STATE0 = (a b e f), STATE1 = (c d g h) ---
    __m128i abef = _mm_set_epi32(f, e, b, a);       // high -> low: f e b a = lanes a,b,e,f
    __m128i cdgh = _mm_set_epi32(h, g, d, c);       // lanes c,d,g,h
    __m128i wk = _mm_set_epi32(W3 + K[3], W2 + K[2], W1 + K[1], W0 + K[0]); // lanes wk0..wk3
    cdgh = _mm_sha256rnds2_epu32(cdgh, abef, wk);
    wk = _mm_shuffle_epi32(wk, 0x0E);
    abef = _mm_sha256rnds2_epu32(abef, cdgh, wk);
    uint32_t out[8];
    _mm_storeu_si128((__m128i *)&out[0], abef);
    _mm_storeu_si128((__m128i *)&out[4], cdgh);
    printf("rnds2 a: %08x %08x %08x %08x %08x %08x %08x %08x\n", out[0], out[1], out[2], out[3], out[4], out[5], out[6], out[7]);

    // same, with the operands the other way round
    abef = _mm_set_epi32(f, e, b, a);
    cdgh = _mm_set_epi32(h, g, d, c);
    wk = _mm_set_epi32(W3 + K[3], W2 + K[2], W1 + K[1], W0 + K[0]);
    cdgh = _mm_sha256rnds2_epu32(abef, cdgh, wk);
    wk = _mm_shuffle_epi32(wk, 0x0E);
    abef = _mm_sha256rnds2_epu32(cdgh, abef, wk);
    _mm_storeu_si128((__m128i *)&out[0], abef);
    _mm_storeu_si128((__m128i *)&out[4], cdgh);
    printf("rnds2 b: %08x %08x %08x %08x %08x %08x %08x %08x\n", out[0], out[1], out[2], out[3], out[4], out[5], out[6], out[7]);
    return 0;
}
