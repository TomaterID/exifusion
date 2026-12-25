// Copyright (c) 2026 Andrey Isaev
// Licensed under the MIT License (see LICENSE).

// Package bridge defines the transport DTOs shared between the Go host and the
// TypeScript frontend.
//
// These types are the wire contract of the Wails boundary. They are
// intentionally provider-neutral and metadata-agnostic: Go must not know
// anything about Google, sidecar schemas, or EXIF tag policy. The frontend
// imports mirror definitions of these shapes from its native adapter.
package bridge

// EnvInfo describes the launch context of the application.
type EnvInfo struct {
	Args          []string `json:"args"`
	ExecutableDir string   `json:"executableDir"`
	Platform      string   `json:"platform"`
}

// FileEntry is one filesystem entry in a recursive listing.
type FileEntry struct {
	Path      string `json:"path"`
	Name      string `json:"name"`
	IsDir     bool   `json:"isDir"`
	Size      int64  `json:"size"`
	ModTimeMs int64  `json:"modTimeMs"`
}

// FilePage is one batch of a recursive listing. Next is the index to request
// next; Done is true on the final batch.
type FilePage struct {
	Items []FileEntry `json:"items"`
	Next  int         `json:"next"`
	Done  bool        `json:"done"`
}

// StatInfo is a compact stat result. A missing path reports Exists=false.
type StatInfo struct {
	Exists    bool  `json:"exists"`
	IsDir     bool  `json:"isDir"`
	Size      int64 `json:"size"`
	ModTimeMs int64 `json:"modTimeMs"`
}

// ExecResult is the raw result of an ExifTool process invocation. ExitCode -1
// means the operation was cancelled.
type ExecResult struct {
	ExitCode int    `json:"exitCode"`
	Stdout   string `json:"stdout"`
	Stderr   string `json:"stderr"`
}
