import React from "react";
import { AmbientGlow } from "./ambient-glow";

export interface TimelineEvent {
  time: string;
  title: string;
  urgency?: "critical" | "high" | "normal";
}

const DEFAULT_EVENTS: TimelineEvent[] = [
  { time: "10:30", title: "Hội nghị thượng đỉnh G7 công bố sáng kiến AI an toàn toàn cầu", urgency: "critical" },
  { time: "09:15", title: "Châu Âu thông qua gói ngân sách chuyển đổi năng lượng sạch 2026", urgency: "high" },
  { time: "07:45", title: "Thị trường hàng hóa Á-Âu phản ứng tích cực với thỏa thuận vận tải mới", urgency: "normal" },
];

export function CrisisTimeline({
  title = "Diễn biến nóng 24h",
  events = DEFAULT_EVENTS,
  className = "",
}: {
  title?: string;
  events?: TimelineEvent[];
  className?: string;
}) {
  return (
    <div
      className={`rounded-3xl border border-amber-500/30 bg-slate-900/90 [html.light_&]:bg-white/90 [html.light_&]:border-amber-200/80 p-5 shadow-2xl backdrop-blur-xl transition-colors duration-300 ${className}`}
    >
      <div className="flex items-center justify-between pb-3 border-b border-white/10 [html.light_&]:border-slate-200/80 mb-3">
        <div className="flex items-center gap-2">
          <span className="flex h-2.5 w-2.5 rounded-full bg-amber-400 animate-ping" aria-hidden="true" />
          <h3 className="text-xs font-bold tracking-wider text-amber-300 [html.light_&]:text-amber-800 uppercase">
            {title}
          </h3>
        </div>
        <span className="text-[10px] text-amber-200 [html.light_&]:text-amber-700 font-mono font-medium">
          Live Briefing
        </span>
      </div>

      <div className="relative pl-3 space-y-3 before:absolute before:left-1 before:top-2 before:bottom-2 before:w-[2px] before:bg-white/20 [html.light_&]:before:bg-slate-300">
        {events.map((ev, idx) => (
          <div key={idx} className="relative group">
            <span
              aria-hidden="true"
              className={`absolute -left-[11px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-slate-950 [html.light_&]:border-white ${
                ev.urgency === "critical"
                  ? "bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)]"
                  : ev.urgency === "high"
                  ? "bg-amber-400"
                  : "bg-slate-400"
              }`}
            />
            <div className="rounded-xl bg-slate-800/90 border border-slate-700/80 [html.light_&]:bg-amber-50/70 [html.light_&]:border-amber-200/70 p-3 hover:bg-slate-750 transition-colors shadow-sm">
              <span className="font-mono text-[11px] text-amber-300 [html.light_&]:text-amber-800 font-bold">
                {ev.time}
              </span>
              <p className="text-xs text-slate-100 [html.light_&]:text-slate-800 font-medium mt-1 line-clamp-2 leading-relaxed">
                {ev.title}
              </p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ScienceDataBox({
  label = "Đột phá Lượng tử 2026",
  metric = "1,000,000",
  unit = "Qubits logic",
  description = "Kiến trúc bẫy ion thế hệ mới đạt ngưỡng chịu lỗi thực nghiệm.",
  className = "",
}: {
  label?: string;
  metric?: string;
  unit?: string;
  description?: string;
  className?: string;
}) {
  return (
    <div
      className={`relative overflow-hidden rounded-3xl border border-indigo-500/30 bg-slate-900/90 [html.light_&]:bg-white/90 [html.light_&]:border-indigo-200/80 p-5 shadow-2xl backdrop-blur-xl transition-colors duration-300 ${className}`}
    >
      <AmbientGlow color="rgba(99, 102, 241, 0.2)" size={160} className="-bottom-8 -right-8" />
      <div className="flex items-center gap-2 pb-3 border-b border-white/10 [html.light_&]:border-slate-200/80 mb-3">
        <span className="flex h-2.5 w-2.5 rounded-full bg-indigo-400" aria-hidden="true" />
        <span className="text-xs font-bold uppercase tracking-wider text-indigo-300 [html.light_&]:text-indigo-700">
          {label}
        </span>
      </div>
      <div className="rounded-xl bg-indigo-950/60 border border-indigo-500/40 [html.light_&]:bg-indigo-50/80 [html.light_&]:border-indigo-200 p-4">
        <div className="flex items-baseline gap-2 font-mono">
          <span className="text-3xl font-black text-white [html.light_&]:text-indigo-950">{metric}</span>
          <span className="text-xs text-indigo-300 [html.light_&]:text-indigo-700 font-bold">{unit}</span>
        </div>
        <p className="mt-2 text-xs text-slate-200 [html.light_&]:text-slate-700 font-medium leading-relaxed">
          {description}
        </p>
      </div>
    </div>
  );
}

export function EVParamWidget({
  modelName = "Hyper-EV GT 2026",
  accel = "1.89s",
  range = "820km",
  charging = "800V / 10-80% 12m",
  className = "",
}: {
  modelName?: string;
  accel?: string;
  range?: string;
  charging?: string;
  className?: string;
}) {
  return (
    <div
      className={`rounded-3xl border border-red-500/30 bg-slate-900/90 [html.light_&]:bg-white/90 [html.light_&]:border-red-200/80 p-5 shadow-2xl backdrop-blur-xl transition-colors duration-300 ${className}`}
    >
      <div className="flex items-center justify-between pb-3 border-b border-white/10 [html.light_&]:border-slate-200/80 mb-3">
        <div className="flex items-center gap-2">
          <span className="flex h-2.5 w-2.5 rounded-full bg-red-400" aria-hidden="true" />
          <span className="text-xs font-bold uppercase tracking-wider text-red-300 [html.light_&]:text-red-700">
            {modelName}
          </span>
        </div>
        <span className="text-[10px] font-mono text-slate-300 [html.light_&]:text-slate-600 font-medium">
          Spec Matrix
        </span>
      </div>

      <div className="grid grid-cols-3 gap-2.5">
        <div className="rounded-xl bg-slate-800/90 border border-slate-700/80 [html.light_&]:bg-slate-50/90 [html.light_&]:border-slate-200/80 p-2.5 text-center shadow-sm">
          <div className="text-[11px] text-slate-300 [html.light_&]:text-slate-600 font-medium">0-100 km/h</div>
          <div className="font-mono text-base font-black text-red-400 mt-0.5">{accel}</div>
        </div>
        <div className="rounded-xl bg-slate-800/90 border border-slate-700/80 [html.light_&]:bg-slate-50/90 [html.light_&]:border-slate-200/80 p-2.5 text-center shadow-sm">
          <div className="text-[11px] text-slate-300 [html.light_&]:text-slate-600 font-medium">Tầm hoạt động</div>
          <div className="font-mono text-base font-black text-white [html.light_&]:text-slate-900 mt-0.5">{range}</div>
        </div>
        <div className="rounded-xl bg-slate-800/90 border border-slate-700/80 [html.light_&]:bg-slate-50/90 [html.light_&]:border-slate-200/80 p-2.5 text-center shadow-sm">
          <div className="text-[11px] text-slate-300 [html.light_&]:text-slate-600 font-medium">Sạc nhanh</div>
          <div className="font-mono text-xs font-black text-emerald-400 mt-1">{charging}</div>
        </div>
      </div>
    </div>
  );
}

export function HealthAirQualityWidget({
  location = "Hà Nội - Hoàn Kiếm",
  aqi = 42,
  status = "Không khí Tốt",
  uv = "3 (Trung bình)",
  className = "",
}: {
  location?: string;
  aqi?: number;
  status?: string;
  uv?: string;
  className?: string;
}) {
  return (
    <div
      className={`rounded-3xl border border-teal-500/30 bg-slate-900/90 [html.light_&]:bg-white/90 [html.light_&]:border-teal-200/80 p-5 shadow-2xl backdrop-blur-xl transition-colors duration-300 ${className}`}
    >
      <div className="flex items-center justify-between pb-3 border-b border-white/10 [html.light_&]:border-slate-200/80 mb-3">
        <div className="flex items-center gap-2">
          <span className="flex h-2.5 w-2.5 rounded-full bg-teal-400" aria-hidden="true" />
          <span className="text-xs font-bold uppercase tracking-wider text-teal-300 [html.light_&]:text-teal-700">
            Môi trường sống
          </span>
        </div>
        <span className="text-[11px] text-slate-300 [html.light_&]:text-slate-600 font-medium">{location}</span>
      </div>

      <div className="rounded-xl bg-teal-950/60 border border-teal-500/40 [html.light_&]:bg-teal-50/80 [html.light_&]:border-teal-200 p-3.5 flex items-center justify-between">
        <div>
          <div className="flex items-baseline gap-2 font-mono">
            <span className="text-3xl font-black text-teal-300 [html.light_&]:text-teal-700">{aqi}</span>
            <span className="text-xs text-teal-400 [html.light_&]:text-teal-600 font-bold">AQI</span>
          </div>
          <p className="text-xs text-slate-100 [html.light_&]:text-slate-800 font-medium mt-1">{status}</p>
        </div>
        <div className="text-right">
          <span className="text-[11px] text-slate-300 [html.light_&]:text-slate-600 font-medium">Chỉ số UV</span>
          <p className="text-xs font-mono font-bold text-amber-300 [html.light_&]:text-amber-700 mt-0.5">{uv}</p>
        </div>
      </div>
    </div>
  );
}
