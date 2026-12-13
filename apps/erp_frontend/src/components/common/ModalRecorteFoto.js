import { useEffect, useRef, useState } from 'react';
import ReactCrop, { centerCrop, makeAspectCrop } from 'react-image-crop';
import 'react-image-crop/dist/ReactCrop.css';
import toast from 'react-hot-toast';

/**
 * Modal de encuadre de una foto en proporción 4:3 (horizontal) o 3:4 (vertical).
 *
 * Props:
 *   src            object URL de la imagen a recortar. Si está vacío no se muestra.
 *   titulo         Texto del encabezado.
 *   aspectoInicial 4/3 (por defecto) o 3/4 para iniciar en vertical.
 *   procesando     true mientras se sube/guarda: bloquea los botones.
 *   onCancelar     fn()
 *   onAplicar      fn(file) — recibe el recorte ya renderizado como JPEG.
 */
export default function ModalRecorteFoto({
  src, titulo = 'Encuadrar foto', aspectoInicial = 4 / 3,
  procesando = false, onCancelar, onAplicar,
}) {
  const imgRef = useRef(null);
  const [crop, setCrop] = useState();
  const [completedCrop, setCompletedCrop] = useState();
  const [aspect, setAspect] = useState(aspectoInicial);

  useEffect(() => {
    setCrop(undefined);
    setCompletedCrop(undefined);
    setAspect(aspectoInicial);
  }, [src, aspectoInicial]);

  if (!src) return null;

  const recorteCentrado = (image, aspecto) => {
    const { width, height } = image;
    return centerCrop(
      makeAspectCrop({ unit: 'px', width: Math.min(width, 320) }, aspecto, width, height),
      width,
      height,
    );
  };

  const onImageLoad = (e) => {
    const c = recorteCentrado(e.currentTarget, aspect);
    setCrop(c);
    setCompletedCrop(c);
  };

  const alternarOrientacion = () => {
    const nuevo = aspect === 4 / 3 ? 3 / 4 : 4 / 3;
    setAspect(nuevo);
    if (!imgRef.current) return;
    const c = recorteCentrado(imgRef.current, nuevo);
    setCrop(c);
    setCompletedCrop(c);
  };

  const aplicar = async () => {
    if (!imgRef.current || !completedCrop) {
      toast.error('Seleccione un área de recorte.');
      return;
    }
    const image = imgRef.current;
    const canvas = document.createElement('canvas');
    const scaleX = image.naturalWidth / image.width;
    const scaleY = image.naturalHeight / image.height;
    canvas.width = Math.max(1, completedCrop.width * scaleX);
    canvas.height = Math.max(1, completedCrop.height * scaleY);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(
      image,
      completedCrop.x * scaleX, completedCrop.y * scaleY,
      completedCrop.width * scaleX, completedCrop.height * scaleY,
      0, 0, canvas.width, canvas.height,
    );
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.92));
    if (!blob) { toast.error('No se pudo procesar la imagen.'); return; }
    onAplicar(new File([blob], 'foto.jpg', { type: 'image/jpeg' }));
  };

  return (
    <div className="modal d-block" style={{ background: 'rgba(0,0,0,0.75)', zIndex: 1080 }}>
      <div className="modal-dialog modal-dialog-centered" style={{ maxWidth: 560 }}>
        <div className="modal-content shadow">
          <div className="modal-header bg-success text-white">
            <h5 className="modal-title">
              <i className="bi bi-crop me-2"></i>{titulo} ({aspect === 4 / 3 ? '4×3' : '3×4'})
            </h5>
            <button type="button" className="btn-close btn-close-white" onClick={onCancelar} disabled={procesando}></button>
          </div>
          <div className="modal-body text-center">
            <ReactCrop crop={crop} onChange={c => setCrop(c)} onComplete={c => setCompletedCrop(c)}
              aspect={aspect} minWidth={60}>
              <img ref={imgRef} src={src} alt="Recortar" onLoad={onImageLoad}
                style={{ maxHeight: '60vh', maxWidth: '100%' }} />
            </ReactCrop>
            <div className="form-text mt-2">
              Arrastra el cuadro para encuadrar la foto. Girar cambia la orientación 90° entre 4×3 y 3×4.
            </div>
          </div>
          <div className="modal-footer">
            <button type="button" className="btn btn-outline-primary me-auto" onClick={alternarOrientacion}
              disabled={procesando} title="Girar el encuadre 90 grados">
              <i className="bi bi-arrow-clockwise me-1"></i>
              Girar a {aspect === 4 / 3 ? '3×4' : '4×3'}
            </button>
            <button type="button" className="btn btn-outline-secondary" onClick={onCancelar} disabled={procesando}>
              Cancelar
            </button>
            <button type="button" className="btn btn-success" onClick={aplicar} disabled={procesando}>
              {procesando
                ? <span className="spinner-border spinner-border-sm me-1"></span>
                : <i className="bi bi-check2 me-1"></i>}
              {procesando ? 'Subiendo...' : 'Aplicar recorte'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
