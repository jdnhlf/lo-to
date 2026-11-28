"use client";

import { useEffect, useRef, useState } from "react";
import { useLanguage } from "@/components/language-provider";
import type { TranslationKey } from "@/lib/i18n";
import { readScanTarget } from "@/lib/scan-target";

type ScannerStatus =
  | "starting"
  | "scanning"
  | "unrecognised"
  | "unsupported"
  | "denied"
  | "failed";

export function QrScanner({
  onResult,
  onClose,
}: {
  onResult: (value: string) => void;
  onClose: () => void;
}) {
  const { t } = useLanguage();
  const videoRef = useRef<HTMLVideoElement>(null);
  const onResultRef = useRef(onResult);
  const [status, setStatus] = useState<ScannerStatus>("starting");

  useEffect(() => {
    onResultRef.current = onResult;
  }, [onResult]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  useEffect(() => {
    let active = true;
    let stream: MediaStream | null = null;
    let frame = 0;
    let lastDecode = 0;
    let decode: typeof import("jsqr").default | null = null;
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });
    const video = videoRef.current;

    function releaseStream() {
      for (const track of stream?.getTracks() ?? []) track.stop();
      stream = null;
    }

    async function scanFrame() {
      if (!active) return;

      const now = performance.now();
      if (
        video &&
        context &&
        video.readyState >= 2 &&
        video.videoWidth > 0 &&
        now - lastDecode >= 120
      ) {
        lastDecode = now;
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
        decode ??= (await import("jsqr")).default;
        if (!active) return;

        const code = decode(pixels.data, pixels.width, pixels.height);
        if (code) {
          if (readScanTarget(code.data, window.location.origin)) {
            releaseStream();
            onResultRef.current(code.data);
            return;
          }
          setStatus("unrecognised");
        }
      }

      frame = requestAnimationFrame(() => {
        void scanFrame();
      });
    }

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setStatus("unsupported");
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
        });
      } catch (error) {
        if (!active) return;
        setStatus(isPermissionDenied(error) ? "denied" : "failed");
        return;
      }

      if (!active) {
        releaseStream();
        return;
      }

      if (!video || !context) {
        releaseStream();
        setStatus("failed");
        return;
      }

      video.srcObject = stream;
      void video.play().catch(() => {});
      setStatus("scanning");
      frame = requestAnimationFrame(() => {
        void scanFrame();
      });
    }

    void start();

    return () => {
      active = false;
      cancelAnimationFrame(frame);
      releaseStream();
      if (video) {
        video.pause();
        video.srcObject = null;
      }
    };
  }, []);

  const statusKey = statusMessageKey(status);
  const showVideo =
    status === "starting" || status === "scanning" || status === "unrecognised";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="qr-scanner-title"
      data-testid="qr-scanner"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="bg-background flex w-full max-w-md flex-col gap-4 rounded-xl p-4 shadow-xl">
        <div className="flex items-center justify-between gap-3">
          <h2 id="qr-scanner-title" className="text-lg font-semibold">
            {t("scanTitle")}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="min-h-10 rounded-lg border border-zinc-300 px-4 py-2 text-sm font-medium dark:border-zinc-700"
          >
            {t("scanClose")}
          </button>
        </div>

        {showVideo ? (
          <video
            ref={videoRef}
            muted
            playsInline
            autoPlay
            className="aspect-square w-full rounded-lg bg-black object-cover"
          />
        ) : null}

        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          {t("scanHint")}
        </p>

        {statusKey ? (
          <p
            role="alert"
            data-testid="qr-scanner-status"
            className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
          >
            {t(statusKey)}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function statusMessageKey(status: ScannerStatus): TranslationKey | null {
  if (status === "unrecognised") return "scanUnrecognised";
  if (status === "unsupported") return "scanUnsupported";
  if (status === "denied") return "scanPermissionDenied";
  if (status === "failed") return "scanFailed";
  return null;
}

function isPermissionDenied(error: unknown): boolean {
  return (
    error instanceof DOMException &&
    (error.name === "NotAllowedError" ||
      error.name === "PermissionDeniedError" ||
      error.name === "SecurityError")
  );
}
