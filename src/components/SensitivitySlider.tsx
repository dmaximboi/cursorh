export function SensitivitySlider({value, onChange}: {value: number; onChange: (v: number) => void}) {
  return (
    <label className="flex items-center gap-2 text-[11px] text-[var(--text-muted)] shrink-0 w-full">
      Speed
      <input
        type="range"
        min={0.4}
        max={4}
        step={0.1}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        onTouchStart={(e) => e.stopPropagation()}
        className="flex-1 accent-[#2878f0] h-7"
      />
      <span className="font-mono w-8 text-right">{value.toFixed(1)}×</span>
    </label>
  );
}
