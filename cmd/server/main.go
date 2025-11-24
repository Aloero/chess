package main

import (
	"log"

	"chessserver/internal/app"
	"chessserver/internal/config"
)

func main() {
	cfg := config.Load()
	application, err := app.New(cfg)
	if err != nil {
		log.Fatalf("init failed: %v", err)
	}
	if err := application.Run(); err != nil {
		log.Fatalf("server stopped: %v", err)
	}
}
