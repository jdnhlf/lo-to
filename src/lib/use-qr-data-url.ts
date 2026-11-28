"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";

export function useQrDataUrl(value: string): string | null {
  const [qr, setQr] = useState<{ value: string; url: string } | null>(null);

  useEffect(() => {
    if (!value) return;

    let active = true;
    QRCode.toDataURL(value, { width: 640, margin: 4 }).then(
      (url) => {
        if (active) setQr({ value, url });
      },
      () => {
        if (active) setQr({ value, url: "" });
      },
    );

    return () => {
      active = false;
    };
  }, [value]);

  return qr && qr.value === value && qr.url ? qr.url : null;
}
