// Copyright (c) 2026 Andrey Isaev
// Licensed under the MIT License (see LICENSE).

// Package exiftool provides a generic transport to the bundled ExifTool
// process.
//
// It executes argument arrays without a shell and returns raw stdout, stderr,
// and exit code. It knows nothing about EXIF tags, providers, or write policy:
// the frontend builds every argument array and interprets every byte of
// output. One process is spawned per call; the frontend must not depend on
// that, since a persistent -stay_open mode could replace it later without
// changing this API.
package exiftool

import (
	"bytes"
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sync"

	"exifusion/internal/bridge"
)

// Runner executes ExifTool invocations. It resolves the bundled executable at
// construction and supports cancelling the in-flight invocation.
type Runner struct {
	exePath string

	mu     sync.Mutex
	cancel context.CancelFunc
}

// New creates a Runner that locates ExifTool relative to exeDir.
func New(exeDir string) *Runner {
	return &Runner{exePath: locate(exeDir)}
}

// Path returns the resolved ExifTool executable path, or "" when not found.
func (r *Runner) Path() string {
	return r.exePath
}

// locate resolves the ExifTool executable. The explicit environment variable
// wins, then the bundled portable layout, then the working directory.
func locate(exeDir string) string {
	var candidates []string
	if env := os.Getenv("EXIFUSION_EXIFTOOL"); env != "" {
		candidates = append(candidates, env)
	}
	if exeDir != "" {
		candidates = append(candidates,
			filepath.Join(exeDir, "runtime", "exiftool.exe"),
			filepath.Join(exeDir, "exiftool.exe"),
		)
	}
	if wd, err := os.Getwd(); err == nil {
		candidates = append(candidates,
			filepath.Join(wd, "runtime", "exiftool.exe"),
			filepath.Join(wd, "exiftool.exe"),
		)
	}
	for _, c := range candidates {
		if info, err := os.Stat(c); err == nil && !info.IsDir() {
			return c
		}
	}
	return ""
}

// Exec runs ExifTool with the given arguments and no shell. The parent context
// must remain valid for the process lifetime.
//
// The result is returned verbatim: a non-zero exit code is not an error here,
// because the Windows standalone ExifTool exits 0 even for file-level failures
// and reports them on stderr instead; the frontend owns that interpretation.
func (r *Runner) Exec(parent context.Context, args []string) (bridge.ExecResult, error) {
	if r.exePath == "" {
		return bridge.ExecResult{}, fmt.Errorf("bundled ExifTool not found")
	}
	ctx, cancel := context.WithCancel(parent)
	r.mu.Lock()
	r.cancel = cancel
	r.mu.Unlock()

	defer func() {
		r.mu.Lock()
		r.cancel = nil
		r.mu.Unlock()
		cancel()
	}()

	cmd := exec.CommandContext(ctx, r.exePath, args...)
	cmd.Dir = filepath.Dir(r.exePath)
	applyNoConsole(cmd)

	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr

	err := cmd.Run()
	if ctx.Err() != nil {
		return bridge.ExecResult{ExitCode: -1, Stdout: stdout.String(), Stderr: "cancelled"}, nil
	}
	if err != nil {
		if exitErr, ok := err.(*exec.ExitError); ok {
			return bridge.ExecResult{ExitCode: exitErr.ExitCode(), Stdout: stdout.String(), Stderr: stderr.String()}, nil
		}
		return bridge.ExecResult{}, err
	}
	return bridge.ExecResult{ExitCode: 0, Stdout: stdout.String(), Stderr: stderr.String()}, nil
}

// Cancel cancels the in-flight ExifTool invocation. It returns false when no
// invocation is currently running.
func (r *Runner) Cancel() bool {
	r.mu.Lock()
	c := r.cancel
	r.mu.Unlock()
	if c == nil {
		return false
	}
	c()
	return true
}
