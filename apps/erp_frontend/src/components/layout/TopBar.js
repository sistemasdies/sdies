/**
 * Barra superior de página.
 * sticky=true la fija al borde superior mientras el contenido hace scroll.
 */
export default function TopBar({ title, children, LabelVersion, sticky = false, actions }) {
  return (
    <div className="d-flex align-items-center justify-content-between px-4 py-3
                    bg-white border-bottom shadow-sm"
      style={sticky ? { position: 'sticky', top: 0, zIndex: 1020 } : undefined}>
      <div className="d-flex align-items-center gap-3">
        <h5 className="mb-0 fw-semibold text-dark">{title}</h5>
        {children}
      </div>
      <div className="d-flex align-items-center gap-2">
        {actions}
        {LabelVersion && <span className="text-muted small">{LabelVersion}</span>}
        <span className="text-muted small">
          {new Date().toLocaleDateString('es-CO', {
            weekday: 'long', day: '2-digit', month: 'long', year: 'numeric'
          })}
        </span>
      </div>
    </div>
  );
}
