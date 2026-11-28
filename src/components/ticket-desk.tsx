"use client";

import { useEffect, useId, useState, type FormEvent } from "react";
import QRCode from "qrcode";
import type {
  ClientMessage,
  SessionState,
  Ticket,
  TicketDesk as DeskCounts,
} from "../../shared/protocol";
import { useLanguage } from "@/components/language-provider";
import { useOrigin } from "@/lib/use-origin";

type TicketDeskProps = {
  session: SessionState;
  desk: DeskCounts;
  send: (message: ClientMessage) => void;
};

const MIN_BATCH = 1;
const MAX_BATCH = 200;

export function TicketDesk({ session, desk, send }: TicketDeskProps) {
  const { t } = useLanguage();
  const origin = useOrigin();
  const [count, setCount] = useState("10");
  const [formError, setFormError] = useState<string | null>(null);
  const [openTicket, setOpenTicket] = useState<Ticket | null>(null);

  function handleGenerate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = Number(count);
    if (!Number.isInteger(value) || value < MIN_BATCH || value > MAX_BATCH) {
      setFormError(t("deskTicketsInvalid"));
      return;
    }
    setFormError(null);
    send({ type: "generate-tickets", count: value });
  }

  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-lg font-medium">{t("deskTitle")}</h2>

      <dl
        data-testid="desk-counts"
        className="grid grid-cols-2 gap-2 sm:grid-cols-4"
      >
        <Counter label={t("deskGenerated")} value={desk.generated} />
        <Counter label={t("deskClaimed")} value={desk.claimed} />
        <Counter label={t("deskUnclaimed")} value={desk.unclaimed} />
        <Counter label={t("deskRevoked")} value={desk.revoked} />
      </dl>

      <form
        onSubmit={handleGenerate}
        className="flex flex-wrap items-end gap-3 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800"
      >
        <label htmlFor="desk-count" className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{t("deskCountLabel")}</span>
          <input
            id="desk-count"
            name="count"
            type="number"
            inputMode="numeric"
            min={MIN_BATCH}
            max={MAX_BATCH}
            value={count}
            onChange={(event) => setCount(event.target.value)}
            className="w-24 rounded-lg border border-zinc-300 px-3 py-2 dark:border-zinc-700 dark:bg-zinc-900"
          />
        </label>
        <button
          type="submit"
          className="min-h-10 rounded-lg bg-zinc-900 px-5 py-2 text-base font-medium text-white dark:bg-zinc-100 dark:text-zinc-900"
        >
          {t("deskGenerate")}
        </button>
        {formError ? (
          <p
            role="alert"
            className="w-full text-sm text-red-700 dark:text-red-300"
          >
            {formError}
          </p>
        ) : null}
      </form>

      {session.tickets.length === 0 ? (
        <p className="rounded-lg border border-dashed border-zinc-300 px-3 py-2 text-sm text-zinc-500 dark:border-zinc-700">
          {t("deskEmpty")}
        </p>
      ) : (
        <ul className="flex flex-col gap-2 overflow-x-auto">
          {session.tickets.map((ticket) => (
            <li
              key={ticket.id}
              data-testid="ticket-row"
              data-ticket-id={ticket.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-zinc-200 px-3 py-2 dark:border-zinc-800"
            >
              <div className="flex min-w-0 items-center gap-3">
                <span
                  data-testid="ticket-code"
                  className="font-mono text-lg tracking-widest"
                >
                  {ticket.code}
                </span>
                <TicketGrid rows={ticket.rows} />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-zinc-600 dark:text-zinc-300">
                  {ticketStatusLabel(ticket, session, t)}
                </span>
                <button
                  type="button"
                  onClick={() => setOpenTicket(ticket)}
                  className="min-h-10 rounded-lg border border-zinc-300 px-3 py-1 text-sm font-medium dark:border-zinc-700"
                >
                  {t("deskShowQr")}
                </button>
                {!ticket.revoked && ticket.ownerId === null ? (
                  <button
                    type="button"
                    onClick={() =>
                      send({ type: "revoke-ticket", ticketId: ticket.id })
                    }
                    className="min-h-10 rounded-lg border border-red-300 px-3 py-1 text-sm font-medium text-red-700 dark:border-red-800 dark:text-red-300"
                  >
                    {t("deskRevoke")}
                  </button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      {openTicket ? (
        <TicketQrDialog
          ticket={openTicket}
          origin={origin}
          onClose={() => setOpenTicket(null)}
        />
      ) : null}
    </section>
  );
}

type Translate = ReturnType<typeof useLanguage>["t"];

function ticketStatusLabel(
  ticket: Ticket,
  session: SessionState,
  t: Translate,
) {
  if (ticket.revoked) return t("deskStatusRevoked");
  if (ticket.ownerId === null) return t("deskStatusUnclaimed");
  const owner = session.players.find((player) => player.id === ticket.ownerId);
  return t("deskStatusClaimed", { nickname: owner?.nickname ?? "?" });
}

function Counter({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border border-zinc-200 px-3 py-2 dark:border-zinc-800">
      <dt className="text-xs font-medium tracking-widest text-zinc-500 uppercase">
        {label}
      </dt>
      <dd className="font-mono text-2xl">{value}</dd>
    </div>
  );
}

function TicketGrid({ rows }: { rows: number[][] }) {
  return (
    <div className="grid grid-cols-5 gap-1 font-mono text-xs text-zinc-600 dark:text-zinc-300">
      {rows.flatMap((row, rowIndex) =>
        row.map((number, columnIndex) => (
          <span
            key={`${rowIndex}-${columnIndex}`}
            className="flex h-6 min-w-6 items-center justify-center rounded border border-zinc-200 px-1 dark:border-zinc-700"
          >
            {number}
          </span>
        )),
      )}
    </div>
  );
}

type TicketQrDialogProps = {
  ticket: Ticket;
  origin: string;
  onClose: () => void;
};

function TicketQrDialog({ ticket, origin, onClose }: TicketQrDialogProps) {
  const { t } = useLanguage();
  const titleId = useId();
  const [qr, setQr] = useState<{ token: string; url: string } | null>(null);
  const qrUrl = qr && qr.token === ticket.token ? qr.url : null;

  useEffect(() => {
    let active = true;
    if (!origin) return;

    QRCode.toDataURL(`${origin}/t/${ticket.token}`, {
      width: 640,
      margin: 4,
    }).then(
      (url) => {
        if (active) setQr({ token: ticket.token, url });
      },
      () => {
        if (active) setQr({ token: ticket.token, url: "" });
      },
    );

    return () => {
      active = false;
    };
  }, [origin, ticket.token]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 print:static print:block print:bg-white print:p-0">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="flex max-h-full w-full max-w-sm flex-col gap-4 overflow-y-auto rounded-xl bg-white p-6 text-zinc-900 print:max-h-none print:max-w-none print:overflow-visible print:p-0"
      >
        <div
          data-print-ticket
          className="flex flex-col items-center gap-3 bg-white text-black"
        >
          {qrUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              data-testid="ticket-qr"
              src={qrUrl}
              alt={t("deskQrAlt", { code: ticket.code })}
              className="h-64 w-64"
            />
          ) : null}
          <p id={titleId} className="font-mono text-4xl tracking-widest">
            {ticket.code}
          </p>
          {qrUrl ? (
            <p className="text-center text-sm">
              {t("deskQrHint", { code: ticket.code })}
            </p>
          ) : null}
        </div>

        <div className="flex gap-2 print:hidden">
          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-10 flex-1 rounded-lg bg-zinc-900 px-4 py-2 text-base font-medium text-white"
          >
            {t("deskPrint")}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-10 flex-1 rounded-lg border border-zinc-300 px-4 py-2 text-base font-medium"
          >
            {t("deskClose")}
          </button>
        </div>
      </div>
    </div>
  );
}
