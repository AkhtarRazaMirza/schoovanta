type WorkspaceLoadingProps = {
  label: string;
};

export function WorkspaceLoading({ label }: WorkspaceLoadingProps) {
  return (
    <main className="dashboard-loading">
      <section className="workspace-loading" role="status" aria-live="polite">
        <span className="workspace-loading-label">{label}</span>
        <span className="workspace-loading-title" aria-hidden="true" />
        <div className="workspace-loading-grid" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
        <span className="workspace-loading-line" aria-hidden="true" />
        <span className="workspace-loading-line workspace-loading-line-short" aria-hidden="true" />
      </section>
    </main>
  );
}
