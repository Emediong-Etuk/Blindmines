import "server-only";
import { NextResponse } from "next/server";
import { z } from "zod";
import { isAddress, getAddress } from "viem";

export const AddressSchema = z
  .string()
  .trim()
  .refine((a) => isAddress(a), "Invalid address")
  .transform((a) => getAddress(a));

export const OnboardBody = z.object({
  address: AddressSchema,
  turnstileToken: z.string().min(1).max(4096),
});

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { "cache-control": "no-store" } });
}

export function err(status: number, error: string, extra: Record<string, unknown> = {}) {
  return json({ error, ...extra }, status);
}

/** Structured log line without secrets or PII (addresses are public on-chain; IPs are never logged). */
export function log(event: string, fields: Record<string, unknown>) {
  console.log(JSON.stringify({ ts: new Date().toISOString(), event, ...fields }));
}

export async function readJson(req: Request, maxBytes = 8_192): Promise<unknown> {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > maxBytes) throw new Error("too large");
  const text = await req.text();
  if (text.length > maxBytes) throw new Error("too large");
  return JSON.parse(text);
}
