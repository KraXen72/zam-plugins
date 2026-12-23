// The WORLD vocoder, called the way OpenUtau's WORLDLINE-R calls it
// (cpp/worldline/worldline.cpp: WorldAnalysisF0In and WorldSynthesis; MIT,
// Copyright (c) 2014 StAkira). Built by build.sh, together with WORLD and
// OpenUtau's patch to it. Everything else is in ../worldline.js.
#include <stdlib.h>
#include <vector>
#include "world/cheaptrick.h"
#include "world/d4c.h"
#include "world/synthesis.h"
#define API extern "C" __attribute__((visibility("default")))

static const int kFs = 44100, kFft = 2048, kBins = kFft / 2 + 1;
static std::vector<double*> rows(double* p, int n) {
  std::vector<double*> r(n);
  for (int i = 0; i < n; ++i) r[i] = p + (size_t)i * kBins;
  return r;
}

API void* wl_new(int bytes) { return malloc(bytes); }
API void wl_free(void* p) { free(p); }

// Frame i lies at sample first + i * hop.
API void wl_analyze(const double* x, int n, const double* f0, int frames, int hop, int first, double* sp, double* ap) {
  std::vector<double> ts(frames);
  for (int i = 0; i < frames; ++i) ts[i] = (first + (double)i * hop) / kFs;
  auto s = rows(sp, frames), a = rows(ap, frames);
  CheapTrickOption c;
  InitializeCheapTrickOption(kFs, &c);
  c.f0_floor = GetF0FloorForCheapTrick(kFs, kFft);
  c.fft_size = kFft;
  CheapTrick(x, n, kFs, ts.data(), f0, frames, &c, s.data());
  D4COption d;
  InitializeD4COption(&d);
  d.threshold = 0;
  D4C(x, n, kFs, ts.data(), f0, frames, kFft, &d, a.data());
}

// tension: gains on the voiced part's power, per frame and bin.
API void wl_synth(const double* f0, int frames, double* sp, double* ap, int hop, double* tension,
                  double* breath, double* voice, int length, double* y) {
  auto s = rows(sp, frames), a = rows(ap, frames), t = rows(tension, frames);
  Synthesis(f0, frames, s.data(), a.data(), kFft, hop * 1000.0 / kFs, kFs, t.data(), breath, voice, length, y);
}
