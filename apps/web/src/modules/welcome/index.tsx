import { useNavigate } from 'react-router-dom';

const capabilities = [
  {
    title: '角色设定',
    desc: '定义人设、目标与回答风格',
    icon: (
      <>
        <circle cx="12" cy="8" r="3.2" />
        <path d="M5.5 19c0-3.2 2.9-5.4 6.5-5.4s6.5 2.2 6.5 5.4" />
      </>
    ),
  },
  {
    title: '知识库',
    desc: '接入专属文档与数据',
    icon: (
      <>
        <path d="M12 6.5C10 5.2 7.6 4.9 5 5.8v11.7c2.6-.9 5-.6 7 .7 2-1.3 4.4-1.6 7-.7V5.8c-2.6-.9-5-.6-7 .7Z" />
        <path d="M12 6.5v11.7" />
      </>
    ),
  },
  {
    title: '工具调用',
    desc: '连接外部 API 与能力',
    icon: <path d="M13 3 5.5 13.5H11l-1 7.5 8.5-10.5H12l1-7.5Z" />,
  },
  {
    title: '工作流编排',
    desc: '串联多步骤任务流程',
    icon: (
      <>
        <rect x="3" y="4" width="6.5" height="5" rx="1.2" />
        <rect x="14.5" y="15" width="6.5" height="5" rx="1.2" />
        <path d="M9.25 6.5h3.5a3 3 0 0 1 3 3v5.5" />
      </>
    ),
  },
  {
    title: '调试评估',
    desc: '测试并持续优化效果',
    icon: (
      <>
        <circle cx="12" cy="12" r="8" />
        <circle cx="12" cy="12" r="3.6" />
        <path d="M12 12 15 9" />
      </>
    ),
  },
];

function CapabilityIcon({ children }: { children: React.ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

export function WelcomePage() {
  const navigate = useNavigate();
  const handleGoLogin = () => {
    navigate('/login');
  };

  return (
    <main className="app-shell">
      <div className="welcome-container">
        <section className="welcome-intro" aria-labelledby="page-title">
          <div className="welcome-brand-row">
            <div className="brand-mark">MC</div>
            <p className="eyebrow">Minicoze web</p>
          </div>
          <h1 id="page-title">
            可视化 AI Agent
            <br />
            搭建平台
          </h1>
          <p className="summary">从角色设定到工作流编排，把想法变成一个真正能干活的智能体。</p>
          <button className="auth-submit welcome-cta" type="button" onClick={handleGoLogin}>
            <span>进入平台</span>
            <svg className="cta-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </button>
        </section>

        <section className="capability-showcase" aria-label="核心能力">
          {capabilities.map((item) => (
            <article className="capability-card" key={item.title}>
              <span className="capability-icon">
                <CapabilityIcon>{item.icon}</CapabilityIcon>
              </span>
              <div className="capability-text">
                <h2 className="capability-title">{item.title}</h2>
                <p className="capability-desc">{item.desc}</p>
              </div>
            </article>
          ))}
        </section>
      </div>
    </main>
  );
}
