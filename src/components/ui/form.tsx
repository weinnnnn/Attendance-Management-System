const inputCls =
  'w-full rounded-xl border border-[rgb(var(--border))] bg-[rgb(var(--surface)/0.9)] px-3 py-2.5 text-sm ' +
  'placeholder:text-[var(--muted-foreground)] focus:border-[var(--primary)] min-h-[44px] sm:min-h-[40px]'

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`${inputCls} ${props.className ?? ''}`} />
}

export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={`${inputCls} ${props.className ?? ''}`} />
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`${inputCls} ${props.className ?? ''}`} />
}
