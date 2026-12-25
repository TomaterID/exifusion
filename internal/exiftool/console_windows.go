// Copyright (c) 2026 Andrey Isaev
// Licensed under the MIT License (see LICENSE).

//go:build windows

package exiftool

import (
	"os/exec"
	"syscall"
)

// applyNoConsole prevents a new console window from flashing every time the
// GUI host spawns the console-subsystem exiftool.exe.
func applyNoConsole(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{
		HideWindow:    true,
		CreationFlags: 0x08000000, // CREATE_NO_WINDOW
	}
}
