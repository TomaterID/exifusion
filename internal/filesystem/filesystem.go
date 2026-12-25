// Copyright (c) 2026 Andrey Isaev
// Licensed under the MIT License (see LICENSE).

// Package filesystem provides generic filesystem primitives for the native
// host: recursive listing, text I/O, and stat.
//
// It is provider-agnostic by design. Paths are opaque strings here; any
// interpretation of what a path means (sidecar, media, report) happens in the
// frontend.
package filesystem

import (
	"io"
	"os"
	"path/filepath"
	"sort"

	"exifusion/internal/bridge"
)

// FS is a stateless wrapper around the local filesystem.
type FS struct{}

// New creates a filesystem wrapper.
func New() *FS {
	return &FS{}
}

// List returns one page of a recursive listing of dir.
//
// offset is the index to start from and limit caps the page size (<=0 means no
// cap). Entries are sorted by path so pagination is stable across calls. The
// root directory itself is included, matching filepath.WalkDir semantics.
func (f *FS) List(dir string, offset, limit int) (bridge.FilePage, error) {
	entries := make([]bridge.FileEntry, 0, 256)
	err := filepath.WalkDir(dir, func(path string, d os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		entries = append(entries, bridge.FileEntry{
			Path:      path,
			Name:      d.Name(),
			IsDir:     d.IsDir(),
			Size:      info.Size(),
			ModTimeMs: info.ModTime().UnixMilli(),
		})
		return nil
	})
	if err != nil {
		return bridge.FilePage{}, err
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].Path < entries[j].Path })

	if offset < 0 {
		offset = 0
	}
	if offset > len(entries) {
		offset = len(entries)
	}
	end := len(entries)
	if limit > 0 && offset+limit < end {
		end = offset + limit
	}
	return bridge.FilePage{
		Items: entries[offset:end],
		Next:  end,
		Done:  end >= len(entries),
	}, nil
}

// ReadTextFile reads a UTF-8 text file.
func (f *FS) ReadTextFile(path string) (string, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return "", err
	}
	return string(b), nil
}

// WriteTextFile writes a UTF-8 text file, creating parent directories.
func (f *FS) WriteTextFile(path, content string) error {
	if dir := filepath.Dir(path); dir != "" {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return err
		}
	}
	return os.WriteFile(path, []byte(content), 0o644)
}

// Stat returns a compact stat result. A missing path yields Exists=false rather
// than an error, so the frontend can probe paths without exception handling.
func (f *FS) Stat(path string) (bridge.StatInfo, error) {
	info, err := os.Stat(path)
	if err != nil {
		if os.IsNotExist(err) {
			return bridge.StatInfo{Exists: false}, nil
		}
		return bridge.StatInfo{}, err
	}
	return bridge.StatInfo{
		Exists:    true,
		IsDir:     info.IsDir(),
		Size:      info.Size(),
		ModTimeMs: info.ModTime().UnixMilli(),
	}, nil
}

// CopyFile copies the contents of src to dst, creating parent directories and
// overwriting an existing dst. It streams the bytes, so it does not require
// loading the whole file into memory.
func (f *FS) CopyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()

	info, err := in.Stat()
	if err != nil {
		return err
	}

	if dir := filepath.Dir(dst); dir != "" {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return err
		}
	}

	out, err := os.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, info.Mode().Perm())
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	return out.Close()
}

// MoveFile renames src to dst, replacing an existing dst. Both paths must be on
// the same filesystem.
func (f *FS) MoveFile(src, dst string) error {
	return os.Rename(src, dst)
}

// DeleteFile removes a file. A missing path is treated as success so the
// frontend can clean up best-effort without probing first.
func (f *FS) DeleteFile(path string) error {
	err := os.Remove(path)
	if err != nil && os.IsNotExist(err) {
		return nil
	}
	return err
}
