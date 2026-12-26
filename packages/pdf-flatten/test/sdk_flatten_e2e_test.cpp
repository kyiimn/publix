// End-to-end cross-validation against the public callas pdfToolbox SDK API.
//
// This exercises the *documented* high-level entry point (`PTB::LibInitializer`
// -> `PTB::PRC::Engine` -> `PTB::preflight`) with the shipped flattening
// profile `var/Profiles/PDF fixups/Flatten transparency (high resolution).kfpx`
// and compares its output against this repo's `flatten-pdf flatten`, using the
// repo's existing `test/compare_render.py` pixel comparator and its thresholds
// (per-channel diff > 16 counts as changed; fewer than 5000 changed pixels).
//
// Licensing: the SDK needs a keycode (env `AGM_KEYCODE`, optional add-on
// `AGM_KEYCODE_ADDON`).  Without it the SDK aborts with `error #4105` under
// "using local licensing", so this test prints `SKIP: licence (no keycode)`
// and exits 0 — the expected CI state.  With keycodes present the whole SDK
// session runs in a forked child, so an abort/segfault cannot kill the suite.
//
// The binary is only built when the SDK headers and lib are present (see
// CMakeLists.txt); `test/run-tests.sh` runs it only if the executable exists.

#define _GNU_SOURCE 1
#include <sys/wait.h>
#include <unistd.h>

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <sstream>
#include <string>
#include <vector>

#include "ptb.hpp"

#ifndef AGM_SDK_ROOT
#error "AGM_SDK_ROOT must be defined by CMake"
#endif
#ifndef PDF_FLATTEN_SRC
#error "PDF_FLATTEN_SRC must be defined by CMake"
#endif

namespace {

constexpr const char* kProfileRel =
    "var/Profiles/PDF fixups/Flatten transparency (high resolution).kfpx";

// ---- Minimal no-op callbacks (the SDK requires concrete subclasses). -------

class QuietProgress : public PTB::ProgressCB {
 public:
  bool operator()(PTB_uint32_t, PTB_uint32_t, PTB_EPreflightPart,
                  const PTB::UTF8_str_t&) const override {
    return true;
  }
  bool operator()(PTB_uint32_t, PTB_uint32_t,
                  const PTB::UTF8_str_t&) const override {
    return true;
  }
  bool operator()(PTB_uint32_t, PTB_uint32_t) const override { return true; }
};

class QuietFixup : public PTB::FixupCallback {
 public:
  void operator()(const PTB::PRC::Engine&, PTB_PRCFxupID, PTB_EFixupState,
                  const PTB::UTF8_str_t&) const override {}
};

class QuietHit : public PTB::HitCallback {
 public:
  PTB_EHitCBResult operator()(const PTB::PRC::Engine&, PTB_PRCProfID,
                              PTB_PRCRuleID, PTB_ResultID, PTB_HitID,
                              PTB_PRCERuleCheckSeverity,
                              PTB_uint32_t) const override {
    return PTB_ehcbrContinue;
  }
};

class QuietDynParam : public PTB::PRC::EnumCB<PTB_PRCDynParamID> {
 public:
  void operator()(PTB_PRCDynParamID) const override {}
};

class SaveTo : public PTB::SaveCallback {
 public:
  explicit SaveTo(PTB::Path_t p) : path_(std::move(p)) {}
  PTB::Path_t operator()(PTB_ResultID, PTB_ESaveAsReason,
                         PTB_ESaveAsReasonPDFX, PTB_EPDFXVersion,
                         PTB_ESaveAsReasonPDFA,
                         PTB_EPDFAVersion,
                         const PTB::Path_t&) const override {
    return path_;
  }

 private:
  PTB::Path_t path_;
};

// ---- Child body: initialize the SDK and flatten one fixture. --------------

int SdkFlattenOne(const std::string& profile, const std::string& in,
                  const std::string& out) {
  const char* kc = std::getenv("AGM_KEYCODE");
  const char* kcAddon = std::getenv("AGM_KEYCODE_ADDON");
  const std::string keycode = kc ? kc : "";
  const std::string addon = kcAddon ? kcAddon : "";

  PTB::LibInitializer init(keycode, addon);

  PTB::PRC::Engine engine;
  engine.importPackage(PTB::string_cast<PTB::Path_t>(profile),
                       QuietProgress(),
                       false /*do not ignore hash*/);

  PTB_PRCProfID idProf = engine.getExecProfile();
  if (!PTB::PRC::IsValidID(idProf)) {
    std::fprintf(stderr, "package has no executable profile\n");
    return 3;
  }

  QuietDynParam cbDyn;
  QuietFixup cbFixup;
  QuietHit cbHit;
  QuietProgress cbProg;
  SaveTo cbSave(PTB::string_cast<PTB::Path_t>(out));

  PTB_ResultID id = PTB::preflight(
      PTB::string_cast<PTB::Path_t>(in), engine, idProf, 0u, cbDyn, cbFixup,
      cbHit, cbProg, cbSave, PTB_MAX_HIT_NUM, PTB_MAX_HIT_NUM,
      PTB_MAX_PAGE_DEFAULT_NUM, PTB_escsDefault, "all");
  if (id != PTB_INVALID_ID) PTB_PreflightRelease(id, nullptr);
  return 0;
}

std::string Q(const std::string& s) { return "\"" + s + "\""; }

int RunCmd(const std::string& cmd) {
  std::fflush(stdout);
  int rc = std::system(cmd.c_str());
  return rc;
}

// Runs compare_render.py and returns true when the two images match within the
// repo's threshold (changed pixels < 5000).  Prints the raw comparison line.
bool CompareRenders(const std::string& a, const std::string& b) {
  const std::string py = std::string(PDF_FLATTEN_SRC) + "/test/compare_render.py";
  const std::string tmp = "/tmp/sdk_e2e_cmp.txt";
  std::string cmd =
      "python3 " + Q(py) + " " + Q(a) + " " + Q(b) + " > " + Q(tmp) + " 2>&1";
  if (RunCmd(cmd) != 0) {
    std::printf("  compare_render.py failed\n");
    return false;
  }
  std::ifstream f(tmp);
  std::string report;
  std::getline(f, report);
  std::printf("  %s\n", report.c_str());
  const std::string key = "changed=";
  size_t pos = report.find(key);
  if (pos == std::string::npos) return false;
  long changed = std::strtol(report.c_str() + pos + key.size(), nullptr, 10);
  return changed < 5000;
}

}  // namespace

int main() {
  const char* kc = std::getenv("AGM_KEYCODE");
  if (kc == nullptr || kc[0] == '\0') {
    std::printf("SKIP: licence (no keycode)\n");
    return 0;
  }

  const std::string profile = std::string(AGM_SDK_ROOT) + "/" + kProfileRel;
  if (::access(profile.c_str(), R_OK) != 0) {
    std::printf("SKIP: profile not found (%s)\n", profile.c_str());
    return 0;
  }

  const std::string flatBin =
      std::string(PDF_FLATTEN_SRC) + "/build/flatten-pdf";
  if (::access(flatBin.c_str(), X_OK) != 0) {
    std::printf("SKIP: flatten-pdf not built (%s)\n", flatBin.c_str());
    return 0;
  }

  const char* fixtures[] = {"flat_overlap", "flat_mixed", "blend"};
  int failures = 0;

  for (const char* name : fixtures) {
    const std::string in =
        std::string(PDF_FLATTEN_SRC) + "/test/fixtures/" + name + ".pdf";
    const std::string sdkOut = std::string("/tmp/sdk_e2e_") + name + "_sdk.pdf";
    const std::string ourOut = std::string("/tmp/sdk_e2e_") + name + "_our.pdf";
    std::remove(sdkOut.c_str());
    std::remove(ourOut.c_str());

    // --- SDK flatten in a forked child (abort-safe) ---
    pid_t pid = ::fork();
    if (pid == 0) {
      ::_exit(SdkFlattenOne(profile, in, sdkOut));
    }
    int status = 0;
    bool done = false;
    for (int waited_ms = 0; waited_ms <= 180 * 1000; waited_ms += 50) {
      if (::waitpid(pid, &status, WNOHANG) == pid) {
        done = true;
        break;
      }
      ::usleep(50 * 1000);
    }
    if (!done) {
      ::kill(pid, SIGKILL);
      ::waitpid(pid, &status, 0);
    }
    if (!done) {
      std::printf("%s: FAIL(SDK timeout)\n", name);
      ++failures;
      continue;
    }
    if (WIFSIGNALED(status)) {
      std::printf("%s: FAIL(SDK abort/signal %d)\n", name, WTERMSIG(status));
      ++failures;
      continue;
    }
    if (WEXITSTATUS(status) != 0) {
      std::printf("%s: FAIL(SDK exit %d)\n", name, WEXITSTATUS(status));
      ++failures;
      continue;
    }

    // --- our flatten ---
    std::string flatCmd = Q(flatBin) + " flatten " + Q(in) + " " + Q(ourOut) +
                          " 150 >/dev/null 2>&1";
    if (RunCmd(flatCmd) != 0) {
      std::printf("%s: FAIL(flatten-pdf flatten)\n", name);
      ++failures;
      continue;
    }

    // --- render both and compare ---
    const std::string sdkBmp = std::string("/tmp/sdk_e2e_") + name + "_sdk.bmp";
    const std::string ourBmp = std::string("/tmp/sdk_e2e_") + name + "_our.bmp";
    if (RunCmd(Q(flatBin) + " render " + Q(sdkOut) + " " + Q(sdkBmp) +
               " >/dev/null 2>&1") != 0 ||
        RunCmd(Q(flatBin) + " render " + Q(ourOut) + " " + Q(ourBmp) +
               " >/dev/null 2>&1") != 0) {
      std::printf("%s: FAIL(render)\n", name);
      ++failures;
      continue;
    }
    std::printf("%s: SDK vs flatten-pdf\n", name);
    if (!CompareRenders(sdkBmp, ourBmp)) {
      std::printf("%s: FAIL(pixel compare)\n", name);
      ++failures;
    }
  }

  if (failures != 0) {
    std::printf("sdk_flatten_e2e_test: %d fixture(s) FAILED\n", failures);
    return 1;
  }
  std::printf("sdk_flatten_e2e_test: OK\n");
  return 0;
}
