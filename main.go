// Copyright (c) 2026 Andrey Isaev
// Licensed under the MIT License (see LICENSE).

// Command exifusion is the desktop entry point for the Exifusion application.
//
// It embeds the built frontend assets and launches the Wails v2 shell, binding
// the generic native host (App) to the frontend. The host exposes only
// environment, filesystem, ExifTool transport, dialog, and shell primitives;
// all provider and metadata logic lives in TypeScript.
package main

import (
	"embed"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
)

//go:embed all:frontend/dist
var assets embed.FS

// main launches the Wails application with the Exifusion native host.
func main() {
	app := NewApp()

	err := wails.Run(&options.App{
		Title:     "Exifusion",
		Width:     760,
		Height:    600,
		MinWidth:  640,
		MinHeight: 480,
		AssetServer: &assetserver.Options{
			Assets: assets,
		},
		BackgroundColour: &options.RGBA{R: 18, G: 18, B: 20, A: 1},
		OnStartup:        app.startup,
		Bind: []interface{}{
			app,
		},
	})
	if err != nil {
		println("Exifusion error:", err.Error())
	}
}
