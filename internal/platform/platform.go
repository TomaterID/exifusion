// Copyright (c) 2026 Andrey Isaev
// Licensed under the MIT License (see LICENSE).

// Package platform provides launch context, shell integration, and native
// dialogs for the host.
//
// It is provider-agnostic and knows nothing about EXIF policy. The directory
// picker is delegated to the Wails runtime so no third-party dialog library is
// needed.
package platform

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"

	wailsRuntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

// Platform exposes the OS-level primitives available to the frontend.
type Platform struct {
	exeDir string
}

// New builds a Platform using the executable directory.
func New() *Platform {
	return &Platform{exeDir: executableDir()}
}

// executableDir returns the directory containing the running executable,
// falling back to the working directory when it cannot be resolved.
func executableDir() string {
	if exe, err := os.Executable(); err == nil {
		return filepath.Dir(exe)
	}
	wd, _ := os.Getwd()
	return wd
}

// ExecutableDir returns the directory containing the running executable.
func (p *Platform) ExecutableDir() string {
	return p.exeDir
}

// PlatformName returns the Go platform string.
func (p *Platform) PlatformName() string {
	return runtime.GOOS
}

// Args returns the process launch arguments (without the executable path).
func (p *Platform) Args() []string {
	return os.Args[1:]
}

// SelectDirectory opens a native directory picker through the Wails runtime.
func (p *Platform) SelectDirectory(ctx context.Context) (string, error) {
	return wailsRuntime.OpenDirectoryDialog(ctx, wailsRuntime.OpenDialogOptions{
		Title: "Select the extracted export folder",
	})
}

// OpenPath opens a file or directory with the OS default handler.
func (p *Platform) OpenPath(path string) error {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", path)
	case "darwin":
		cmd = exec.Command("open", path)
	default:
		cmd = exec.Command("xdg-open", path)
	}
	return cmd.Start()
}
