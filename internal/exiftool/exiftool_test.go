package exiftool

import (
	"context"
	"strings"
	"testing"
	"time"

	"exifusion/internal/bridge"
)

func runnerForTest(t *testing.T) *Runner {
	t.Helper()
	r := New("")
	if r.Path() == "" {
		t.Skip("bundled ExifTool not available; set EXIFUSION_EXIFTOOL or place runtime/exiftool.exe")
	}
	return r
}

func TestExecVersion(t *testing.T) {
	r := runnerForTest(t)
	res, err := r.Exec(context.Background(), []string{"-ver"})
	if err != nil {
		t.Fatalf("Exec returned error: %v", err)
	}
	if strings.TrimSpace(res.Stdout) == "" {
		t.Fatalf("expected a version string in stdout, got %q", res.Stdout)
	}
}

// The Windows standalone ExifTool reports file-level failures on stderr while
// still exiting 0. The transport must preserve stderr faithfully so the
// frontend can classify errors.
func TestExecReportsMissingFileOnStderr(t *testing.T) {
	r := runnerForTest(t)
	res, err := r.Exec(context.Background(), []string{"this-file-does-not-exist-12345.jpg"})
	if err != nil {
		t.Fatalf("Exec returned an unexpected transport error: %v", err)
	}
	if !strings.Contains(res.Stderr, "Error: File not found") {
		t.Fatalf("expected 'Error: File not found' on stderr, got %q", res.Stderr)
	}
}

func TestCancel(t *testing.T) {
	r := runnerForTest(t)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	type result struct {
		res bridge.ExecResult
		err error
	}
	done := make(chan result, 1)

	go func() {
		res, err := r.Exec(ctx, []string{"-stay_open", "True", "-@", "-"})
		done <- result{res: res, err: err}
	}()

	// Allow the process to start, then cancel through the runner.
	time.Sleep(500 * time.Millisecond)
	if !r.Cancel() {
		t.Fatalf("expected Cancel to report an active invocation")
	}

	select {
	case r := <-done:
		if r.err != nil {
			t.Fatalf("Exec returned error on cancellation: %v", r.err)
		}
		if r.res.ExitCode != -1 {
			t.Fatalf("expected exit code -1 (cancelled), got %d", r.res.ExitCode)
		}
	case <-time.After(10 * time.Second):
		t.Fatalf("cancellation did not complete in time")
	}

	if r.Cancel() {
		t.Fatalf("expected Cancel to report false when idle")
	}
}

