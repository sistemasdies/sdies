import { useEffect, useState } from 'react';
import MainLayout from '../../components/layout/MainLayout';
import TopBar from '../../components/layout/TopBar';
import PageHeader from '../../components/common/PageHeader';
import Spinner from '../../components/common/Spinner';
import { getControles, saveControles } from '../../api/controles';
import { usePerm } from '../../hooks/usePerm';
import toast from 'react-hot-toast';

export default function ControlesPage() {
  const { canEdit } = usePerm('/configuracion/controles');

  const [form, setForm] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);

  const cargar = () => {
    setCargando(true);
    getControles()
      .then(({ data }) => setForm(data))
      .catch(() => toast.error('No se pudieron cargar los controles'))
      .finally(() => setCargando(false));
  };

  useEffect(() => { cargar(); }, []);

  const guardar = async () => {
    setGuardando(true);
    try {
      await saveControles({ codigo_tercero_editable: !!form?.codigo_tercero_editable });
      toast.success('Controles guardados');
      cargar();
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Error al guardar');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <MainLayout>
      <TopBar title="Controles" />
      <div className="p-4">
        <PageHeader title="2. Controles"
          subtitle="Parámetros generales que condicionan el comportamiento de la aplicación.">
          <button className="btn btn-success" onClick={guardar} disabled={!canEdit || guardando || !form}>
            {guardando ? 'Guardando...' : <><i className="bi bi-check2 me-1"></i>Guardar</>}
          </button>
        </PageHeader>

        {cargando ? (
          <Spinner />
        ) : !form ? (
          <div className="text-muted text-center py-5">No hay controles disponibles.</div>
        ) : (
          <div className="card border-0 shadow-sm">
            <div className="card-body">
              <div className="row g-3">
                <div className="col-12">
                  <div className="d-flex align-items-start justify-content-between border rounded p-3">
                    <div>
                      <div className="fw-semibold">
                        <i className="bi bi-hash me-2 text-success"></i>Código de tercero editable
                      </div>
                      <div className="small text-muted mt-1">
                        Si se desactiva, al crear un tercero el código se genera
                        automáticamente y no se puede escribir a mano, evitando
                        huecos en el consecutivo.
                      </div>
                    </div>
                    <div className="form-check form-switch ms-3" style={{ fontSize: '1.2rem' }}>
                      <input
                        className="form-check-input"
                        type="checkbox"
                        role="switch"
                        id="codigo_tercero_editable"
                        checked={!!form.codigo_tercero_editable}
                        disabled={!canEdit}
                        onChange={e => setForm(f => ({ ...f, codigo_tercero_editable: e.target.checked }))}
                      />
                      <label className="form-check-label small" htmlFor="codigo_tercero_editable">
                        {form.codigo_tercero_editable ? 'Sí (editable)' : 'No (automático)'}
                      </label>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </MainLayout>
  );
}
