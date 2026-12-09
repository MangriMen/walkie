// Thin layer over the sherpa-onnx C API: offline models (transducer, Whisper, CTC, SenseVoice, Paraformer), so JS never builds config structs.
// Approach borrowed from github.com/ymkthr/train-jp (packages/even-g2-asr), adapted for the Russian zipformer.
#include <stdlib.h>
#include <string.h>

#include "sherpa-onnx/c-api/c-api.h"

// kind: 0 transducer (a=encoder b=decoder c=joiner), 1 Whisper (a=encoder b=decoder, lang "" = detect),
// 2 NeMo CTC (a=model), 3 SenseVoice (a=model, lang), 4 Paraformer (a=model), 5 NeMo transducer (like 0).
const SherpaOnnxOfflineRecognizer *asr_create(int kind, const char *a, const char *b, const char *c, const char *tokens,
                                              const char *lang) {
  SherpaOnnxOfflineRecognizerConfig cfg;
  memset(&cfg, 0, sizeof(cfg));
  cfg.feat_config.sample_rate = 16000;
  cfg.feat_config.feature_dim = 80;
  SherpaOnnxOfflineModelConfig *m = &cfg.model_config;
  m->tokens = tokens;
  m->num_threads = 1;
  m->provider = "cpu";
  switch (kind) {
    case 0:
      m->transducer.encoder = a;
      m->transducer.decoder = b;
      m->transducer.joiner = c;
      m->model_type = "transducer";
      break;
    case 1:
      m->whisper.encoder = a;
      m->whisper.decoder = b;
      m->whisper.language = lang ? lang : "";
      m->whisper.task = "transcribe";
      m->whisper.tail_paddings = -1;
      break;
    case 2:
      m->nemo_ctc.model = a;
      break;
    case 3:
      m->sense_voice.model = a;
      m->sense_voice.language = lang ? lang : "";
      m->sense_voice.use_itn = 1;
      break;
    case 4:
      m->paraformer.model = a;
      break;
    case 5:
      m->transducer.encoder = a;
      m->transducer.decoder = b;
      m->transducer.joiner = c;
      m->model_type = "nemo_transducer";
      break;
    default:
      return NULL;
  }
  cfg.decoding_method = "greedy_search";
  return SherpaOnnxCreateOfflineRecognizer(&cfg);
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
