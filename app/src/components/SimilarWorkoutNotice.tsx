import type { DeviceRow, DeviceSimilarity } from "../domain/import/coros-journal"

function metrics(seconds: number, km: number) {
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  const duration = seconds > 0 ? [minutes && minutes + "분", rest && rest + "초"].filter(Boolean).join(" ") : ""
  return [duration, km > 0 && km + "km"].filter(Boolean).join(", ")
}

export function SimilarWorkoutNotice({ review, row }: { review: DeviceSimilarity; row: DeviceRow }) {
  const start = row.startedAt ? new Date(row.startedAt) : null
  const when = start && Number.isFinite(start.getTime()) ? start.toLocaleString("ko-KR", {
    month: "long", day: "numeric", hour: "numeric", minute: "2-digit",
  }) : ""
  return <div className="coros-panel__confirmation">
    <strong>같은 날 비슷한 운동이 있어요</strong>
    <p>선택한 운동: {when} {row.sport} {metrics(row.durationS ?? 0, (row.distanceM ?? 0) / 1000)}</p>
    {review.matches.map((other, index) => <p key={index}>
      일지{review.matches.length > 1 ? " " + (index + 1) : ""}: {other.sport ?? "운동"} {metrics(
        Math.round(Number(other.durationMin) * 60), Number(other.distanceKm))}
    </p>)}
    <p>다른 운동일 때만 새로 저장해 주세요.</p>
  </div>
}
