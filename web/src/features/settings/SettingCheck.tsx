// 整行是同一个开关，避免 Android WebView 转发 label 点击时丢事件或重复触发。
export function SettingCheck({ checked, onChange, children }: {
  checked: boolean;
  onChange: (on: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <button type="button" role="switch" aria-checked={checked}
      className="setting-switch" onClick={() => onChange(!checked)}>
      <span>{children}</span>
      <span aria-hidden className="setting-track" />
    </button>
  );
}
