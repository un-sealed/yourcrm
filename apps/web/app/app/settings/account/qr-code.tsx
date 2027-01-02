import { encode } from "uqr"

/** One path for all dark squares of a QR code: a run of them in a row becomes one rectangle. */
export function qrPath(squares: boolean[][]): string {
  let path = ""
  squares.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue
      const start = x
      while (row[x + 1]) x++
      const width = x - start + 1
      path += `M${start} ${y}h${width}v1h-${width}z`
    }
  })
  return path
}

/** Black on white in the dark theme too, because many scanners need it that way. */
export function QrCode({ text, label }: { text: string; label: string }) {
  const { data } = encode(text, { border: 2 })
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${data.length} ${data.length}`}
      shapeRendering="crispEdges"
      className="h-48 w-48 shrink-0 rounded-[12px] bg-white"
    >
      <path d={qrPath(data)} fill="#000" />
    </svg>
  )
}
