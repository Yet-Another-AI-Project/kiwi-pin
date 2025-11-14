import './styles/tailwind.css';

function bootstrapPlaceholder() {
  const root = document.getElementById('root');
  if (!root) return;
  root.innerHTML = `
    <main
      style="
        font-family: 'SF Pro Display', 'SF Pro Text', 'Source Sans Pro', Inter, system-ui, sans-serif;
        padding: 56px;
        color: #1F1F1F;
        background: linear-gradient(135deg, rgba(136, 192, 106, 0.08), transparent);
        min-height: 100vh;
        display: flex;
        flex-direction: column;
        justify-content: center;
      "
    >
      <section style="max-width: 520px;">
        <span
          style="
            display: inline-flex;
            align-items: center;
            padding: 6px 12px;
            border-radius: 999px;
            background: rgba(136, 192, 106, 0.16);
            color: #5D8A46;
            font-weight: 600;
            font-size: 13px;
            margin-bottom: 16px;
          "
        >
          Kiwi Pin Extension
        </span>
        <h1 style="font-size: 32px; line-height: 1.2; margin: 0 0 16px; font-weight: 600;">
          浏览器扩展开发占位
        </h1>
        <p style="font-size: 16px; line-height: 1.7; color: #6B6B6B; margin: 0;">
          此页面仅用于开发环境的占位展示，实际构建扩展时不会显示该内容。
        </p>
      </section>
    </main>
  `;
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrapPlaceholder);
} else {
  bootstrapPlaceholder();
}


