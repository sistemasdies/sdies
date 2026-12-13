import { useEffect, useState } from 'react';

/**
 * Visor de una foto ampliada con zoom.
 *
 * Props:
 *   url      URL de la foto. Si está vacía no se muestra.
 *   titulo   Texto del encabezado.
 *   onCerrar fn()
 */
export default function ModalVisorFoto({ url, titulo = 'Vista ampliada', onCerrar }) {
  const [zoom, setZoom] = useState(1);

  useEffect(() => { setZoom(1); }, [url]);

  if (!url) return null;

  const cambiarZoom = (delta) => setZoom(z => Math.max(0.5, Math.min(z + delta, 5)));

  return (
    <div className="modal d-block" style={{ background: 'rgba(0,0,0,0.92)', zIndex: 1090 }} onClick={onCerrar}>
      <div className="modal-dialog modal-dialog-centered modal-xl" style={{ pointerEvents: 'none' }}>
        <div className="modal-content bg-transparent border-0" style={{ pointerEvents: 'auto' }}
          onClick={e => e.stopPropagation()}>
          <div className="modal-header border-0 text-white">
            <h5 className="modal-title"><i className="bi bi-image me-2"></i>{titulo}</h5>
            <button type="button" className="btn-close btn-close-white" onClick={onCerrar}></button>
          </div>
          <div className="modal-body text-center overflow-auto" style={{ maxHeight: '75vh' }}>
            <img src={url} alt={titulo}
              style={{ maxWidth: '100%', transform: `scale(${zoom})`, transformOrigin: 'center center' }} />
          </div>
          <div className="modal-footer border-0 justify-content-center">
            <button type="button" className="btn btn-outline-light" onClick={() => cambiarZoom(-0.25)}>
              <i className="bi bi-zoom-out"></i>
            </button>
            <span className="text-white mx-2 small">{Math.round(zoom * 100)}%</span>
            <button type="button" className="btn btn-outline-light" onClick={() => cambiarZoom(0.25)}>
              <i className="bi bi-zoom-in"></i>
            </button>
            <button type="button" className="btn btn-outline-light ms-2" onClick={() => setZoom(1)}>
              <i className="bi bi-aspect-ratio me-1"></i>Original
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
