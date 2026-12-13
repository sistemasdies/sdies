import { useRef, useState } from 'react';
import toast from 'react-hot-toast';
import ModalRecorteFoto from '../../components/common/ModalRecorteFoto';
import ModalVisorFoto from '../../components/common/ModalVisorFoto';
import { subirFotoAsistencia, eliminarFotoAsistencia } from '../../api/actividades';

const TIPOS = [
  { tipo: 'grupo', titulo: 'Grupo en el culto', aspecto: 4 / 3 },
  { tipo: 'predicador', titulo: 'Área del predicador', aspecto: 3 / 4 },
];

const MAX_BYTES = 5 * 1024 * 1024;
const FORMATOS = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * Las dos fotos opcionales de una asistencia ya guardada.
 *
 * Se suben recortadas a Cloudinary: sdies/asistencias/<CodCongregacion>/.
 *
 * Props:
 *   asistencia    registro de asistencia (debe existir en el backend).
 *   onActualizada fn(asistencia) — recibe el registro con las URLs al día.
 */
export default function FotosAsistencia({ asistencia, onActualizada }) {
  const inputRef = useRef(null);
  const [tipoActual, setTipoActual] = useState('grupo');
  const [recorte, setRecorte] = useState(null); // { tipo, src }
  const [procesando, setProcesando] = useState(false);
  const [visor, setVisor] = useState({ url: '', titulo: '' });

  const elegirArchivo = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!FORMATOS.includes(file.type)) {
      toast.error('Formato no permitido. Use JPG, PNG o WebP.');
      return;
    }
    if (file.size > MAX_BYTES) {
      toast.error('La imagen supera los 5 MB.');
      return;
    }
    setRecorte({ tipo: tipoActual, src: URL.createObjectURL(file) });
  };

  const cerrarRecorte = () => {
    if (recorte) URL.revokeObjectURL(recorte.src);
    setRecorte(null);
  };

  const subir = async (file) => {
    const tipo = recorte.tipo;
    cerrarRecorte();
    setProcesando(true);
    try {
      const r = await subirFotoAsistencia(asistencia.id, tipo, file);
      onActualizada(r.data);
      toast.success('Foto guardada');
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'No se pudo subir la foto');
    } finally {
      setProcesando(false);
    }
  };

  const eliminar = async (tipo) => {
    if (!window.confirm('¿Eliminar esta foto?')) return;
    setProcesando(true);
    try {
      await eliminarFotoAsistencia(asistencia.id, tipo);
      onActualizada({ ...asistencia, [`foto_${tipo}`]: '' });
      toast.success('Foto eliminada');
    } catch {
      toast.error('No se pudo eliminar la foto');
    } finally {
      setProcesando(false);
    }
  };

  const infoRecorte = TIPOS.find(t => t.tipo === recorte?.tipo) || TIPOS[0];

  return (
    <>
      <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp"
        className="d-none" onChange={elegirArchivo} />

      <div className="row g-3">
        {TIPOS.map(({ tipo, titulo, aspecto }) => {
          const url = asistencia?.[`foto_${tipo}`] || '';
          return (
            <div className="col-md-6" key={tipo}>
              <div className="border rounded p-2 h-100">
                <div className="d-flex justify-content-between align-items-center mb-2">
                  <span className="small fw-semibold">
                    <i className="bi bi-camera me-1"></i>{titulo}
                  </span>
                  <span className="badge text-bg-light">{aspecto === 4 / 3 ? '4×3' : '3×4'}</span>
                </div>
                {url ? (
                  <img src={url} alt={titulo} className="w-100 rounded"
                    style={{ height: 140, objectFit: 'cover', cursor: 'pointer' }}
                    onClick={() => setVisor({ url, titulo })} />
                ) : (
                  <div className="d-flex align-items-center justify-content-center bg-light rounded text-muted"
                    style={{ height: 140 }}>
                    <i className="bi bi-camera fs-2"></i>
                  </div>
                )}
                <div className="d-flex gap-2 mt-2">
                  <button type="button" className="btn btn-sm btn-outline-success" disabled={procesando}
                    onClick={() => { setTipoActual(tipo); inputRef.current?.click(); }}>
                    <i className="bi bi-upload me-1"></i>{url ? 'Reemplazar' : 'Subir'}
                  </button>
                  {url && (
                    <>
                      <button type="button" className="btn btn-sm btn-outline-primary"
                        onClick={() => setVisor({ url, titulo })} title="Ver ampliada">
                        <i className="bi bi-eye"></i>
                      </button>
                      <button type="button" className="btn btn-sm btn-outline-danger ms-auto"
                        onClick={() => eliminar(tipo)} disabled={procesando} title="Eliminar foto">
                        <i className="bi bi-trash"></i>
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <div className="form-text">Máx. 5 MB · JPG, PNG o WebP · puedes encuadrar y girar cada foto antes de subirla.</div>
      {procesando && (
        <div className="small text-muted mt-2">
          <span className="spinner-border spinner-border-sm me-1"></span>Procesando foto...
        </div>
      )}

      <ModalRecorteFoto
        src={recorte?.src || ''}
        titulo={infoRecorte.titulo}
        aspectoInicial={infoRecorte.aspecto}
        procesando={procesando}
        onCancelar={cerrarRecorte}
        onAplicar={subir} />

      <ModalVisorFoto url={visor.url} titulo={visor.titulo}
        onCerrar={() => setVisor({ url: '', titulo: '' })} />
    </>
  );
}
