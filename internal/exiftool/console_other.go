// Copyright (c) 2026 Andrey Isaev
// Licensed under the MIT License (see LICENSE).

//go:build !windows

package exiftool

import "os/exec"

func applyNoConsole(cmd *exec.Cmd) {}
