import type { Metadata } from "next";
import { Video } from "@/components/video";
import { PITCH_VIDEO_URL, TECH_VIDEO_URL } from "@/lib/config";

export const metadata: Metadata = { title: "Videos" };

export default function VideosPage() {
  return (
    <div className="space-y-6" data-tour="videos">
      <h1 className="font-display text-3xl">Videos</h1>
      <div className="grid gap-6 lg:grid-cols-2">
        <div>
          <h2 className="mb-3 font-display text-xl">Pitch</h2>
          <Video url={PITCH_VIDEO_URL} title="Blind Mines — pitch" />
        </div>
        <div>
          <h2 className="mb-3 font-display text-xl">Technical walkthrough</h2>
          <Video url={TECH_VIDEO_URL} title="Blind Mines — technical walkthrough" />
        </div>
      </div>
    </div>
  );
}
