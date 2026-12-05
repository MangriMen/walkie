// Thin layer over the sherpa-onnx C API: offline transducer, greedy search, so JS never builds config structs.
// Approach borrowed from github.com/ymkthr/train-jp (packages/even-g2-asr), adapted for the Russian zipformer.
#include <stdlib.h>
#include <string.h>

#include "sherpa-onnx/c-api/c-api.h"

const SherpaOnnxOfflineRecognizer *asr_create(const char *encoder, const char *decoder, const char *joiner,
                                              const char *tokens) {
  SherpaOnnxOfflineRecognizerConfig c;
  memset(&c, 0, sizeof(c));
  c.feat_config.sample_rate = 16000;
  c.feat_config.feature_dim = 80;
  c.model_config.transducer.encoder = encoder;
  c.model_config.transducer.decoder = decoder;
  c.model_config.transducer.joiner = joiner;
  c.model_config.tokens = tokens;
  c.model_config.num_threads = 1;
  c.model_config.provider = "cpu";
  c.model_config.model_type = "transducer";
  c.decoding_method = "greedy_search";
  return SherpaOnnxCreateOfflineRecognizer(&c);
}

// The caller frees the returned string.
char *asr_recognize(const SherpaOnnxOfflineRecognizer *r, const float *samples, int32_t n) {
  if (!r) return strdup("");
  const SherpaOnnxOfflineStream *s = SherpaOnnxCreateOfflineStream(r);
  SherpaOnnxAcceptWaveformOffline(s, 16000, samples, n);
  SherpaOnnxDecodeOfflineStream(r, s);
  const SherpaOnnxOfflineRecognizerResult *res = SherpaOnnxGetOfflineStreamResult(s);
  char *text = strdup(res && res->text ? res->text : "");
  if (res) SherpaOnnxDestroyOfflineRecognizerResult(res);
  SherpaOnnxDestroyOfflineStream(s);
  return text;
}
