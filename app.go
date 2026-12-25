// Copyright (c) 2026 Andrey Isaev
// Licensed under the MIT License (see LICENSE).

// App is the generic native host bound to the Wails frontend.
//
// It deliberately exposes only primitive operations: environment, filesystem,
// ExifTool process transport, directory dialog, and shell open/quit. Providers,
// sidecar schemas, EXIF tag policy, and workflow semantics all belong to
// TypeScript, so none of them may appear here. Keeping this boundary free of
// domain knowledge is what allows the frontend to own every business decision.
package main

import (
	"context"

	"github.com/wailsapp/wails/v2/pkg/runtime"

	"exifusion/internal/bridge"
	"exifusion/internal/exiftool"
	"exifusion/internal/filesystem"
	"exifusion/internal/platform"
)

// App is the Wails-bound host. All fields are resolved in startup, which Wails
// calls before the frontend makes any bound call.
type App struct {
	ctx  context.Context
	exif *exiftool.Runner
	fs   *filesystem.FS
	plat *platform.Platform
}

// NewApp returns an uninitialized host. Wails invokes startup before binding
// calls, so bound methods can rely on the fields being set.
func NewApp() *App {
	return &App{}
}

// startup wires the application context and lazily constructed dependencies.
func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
	a.fs = filesystem.New()
	a.plat = platform.New()
	a.exif = exiftool.New(a.plat.ExecutableDir())
}

// Environment -----------------------------------------------------------

// GetEnv reports the launch context: process arguments, the directory of the
// running executable, and the platform name. The frontend uses the executable
// directory as the default export root for automatic detection.
func (a *App) GetEnv() bridge.EnvInfo {
	return bridge.EnvInfo{
		Args:          a.plat.Args(),
		ExecutableDir: a.plat.ExecutableDir(),
		Platform:      a.plat.PlatformName(),
	}
}

// Filesystem ------------------------------------------------------------

// ListFiles returns one page of a recursive listing of dir. Pagination keeps a
// single bridge payload bounded; the frontend drains pages until Done.
func (a *App) ListFiles(dir string, offset int, limit int) (bridge.FilePage, error) {
	return a.fs.List(dir, offset, limit)
}

// ReadTextFile reads a UTF-8 text file. The frontend uses it for sidecar JSON.
func (a *App) ReadTextFile(path string) (string, error) {
	return a.fs.ReadTextFile(path)
}

// WriteTextFile writes a UTF-8 text file, creating parent directories. The
// frontend uses it to persist the final processing report.
func (a *App) WriteTextFile(path string, content string) error {
	return a.fs.WriteTextFile(path, content)
}

// Stat returns a compact stat result. A missing path reports Exists=false
// rather than an error, so the frontend can probe without exception handling.
func (a *App) Stat(path string) (bridge.StatInfo, error) {
	return a.fs.Stat(path)
}

// CopyFile copies a file, creating parent directories of dst. The frontend uses
// it to stage a temporary sibling before writing mislabeled media.
func (a *App) CopyFile(src string, dst string) error {
	return a.fs.CopyFile(src, dst)
}

// MoveFile renames src to dst, replacing an existing dst. Both paths must be on
// the same filesystem.
func (a *App) MoveFile(src string, dst string) error {
	return a.fs.MoveFile(src, dst)
}

// DeleteFile removes a file. A missing path is treated as success.
func (a *App) DeleteFile(path string) error {
	return a.fs.DeleteFile(path)
}

// ExifTool --------------------------------------------------------------

// ExifToolExec runs the bundled ExifTool with the given arguments and no shell.
// It returns the raw stdout, stderr, and exit code verbatim; interpretation of
// ExifTool output is entirely the frontend's job. Exit code -1 means cancelled.
func (a *App) ExifToolExec(args []string) (bridge.ExecResult, error) {
	return a.exif.Exec(a.ctx, args)
}

// ExifToolCancel cancels the in-flight ExifTool invocation. It returns false
// when no invocation is currently running.
func (a *App) ExifToolCancel() bool {
	return a.exif.Cancel()
}

// Dialogs and shell -----------------------------------------------------

// SelectDirectory opens a native directory picker. The frontend calls it only
// when automatic export detection next to the executable fails.
func (a *App) SelectDirectory() (string, error) {
	return a.plat.SelectDirectory(a.ctx)
}

// OpenPath opens a file or directory with the OS default handler, used for the
// "open report" control.
func (a *App) OpenPath(path string) error {
	return a.plat.OpenPath(path)
}

// Quit closes the application. It is bound so the frontend Close button can end
// the process cleanly; window.close() alone does not exit a Wails app.
func (a *App) Quit() {
	runtime.Quit(a.ctx)
}
