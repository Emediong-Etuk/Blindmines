import type { Metadata } from "next";
import { PlayClient } from "./play-client";

export const metadata: Metadata = { title: "Play" };

export default function PlayPage() {
  return (
    <>
      <h1 className="sr-only">Play Blind Mines</h1>
      <PlayClient />
    </>
  );
}
