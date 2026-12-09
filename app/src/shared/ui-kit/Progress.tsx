// A thin progress bar; value 0..1.

export function Progress(props: { value: number }) {
  const pct = () => Math.round(props.value * 100)

  return (
    <div
      class="bar-progress"
      role="progressbar"
      aria-valuemin="0"
      aria-valuemax="100"
      aria-valuenow={String(pct())}
    >
      <div class="bar-fill" style={{ width: `${pct()}%` }} />
    </div>
  )
}
