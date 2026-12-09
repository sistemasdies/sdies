import { useEffect, useState, useCallback } from 'react';
import MainLayout from '../../components/layout/MainLayout';
import TopBar from '../../components/layout/TopBar';
import PageHeader from '../../components/common/PageHeader';
import Spinner from '../../components/common/Spinner';
import EmptyState from '../../components/common/EmptyState';
import {
  getIdiomas, createIdioma, updateIdioma, deleteIdioma, activarIdioma,
} from '../../api/idiomas';
import toast from 'react-hot-toast';
import { usePerm } from '../../hooks/usePerm';

const FORM_VACIO = { CodIdioma: '', Idioma: '' };

const mensajeError = (err, porDefecto) =>
  err?.response?.data?.detail
  || err?.response?.data?.CodIdioma?.[0]
  || err?.response?.data?.Idioma?.[0]
  || porDefecto;

export default function IdiomasPage() {
  const { canAdd, canEdit, canDel } = usePerm(window.location.pathname);

  const [lista,    setLista]    = useState([]);
  const [loading,  setLoading]  = useState(true);
  const [modal,    setModal]    = useState(false);
  const [form,     setForm]     = useState(FORM_VACIO);
  const [editando, setEditando] = useState(null);
  const [saving,   setSaving]   = useState(false);
  const [activando, setActivando] = useState('');

  const cargar = useCallback(() => {
    setLoading(true);
    getIdiomas()
      .then(r => setLista(r.data.results || r.data || []))
      .catch(() => toast.error('No se pudieron cargar los idiomas'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { cargar(); }, [cargar]);

  const activo = lista.find(i => i.activo);

  const abrirNuevo = () => {
    setEditando(null);
    setForm(FORM_VACIO);
    setModal(true);
  };

  const abrirEditar = (i) => {
    setEditando(i);
    setForm({ CodIdioma: i.CodIdioma || '', Idioma: i.Idioma || '' });
    setModal(true);
  };

  const guardar = async (ev) => {
    ev.preventDefault();
    setSaving(true);
    try {
      const payload = {
        CodIdioma: form.CodIdioma.trim().toUpperCase(),
        Idioma: form.Idioma.trim(),
      };
      if (editando) {
        await updateIdioma(editando.CodIdioma, { Idioma: payload.Idioma });
        toast.success('Idioma actualizado');
      } else {
        await createIdioma(payload);
        toast.success('Idioma creado — se copiaron las descripciones del español');
      }
      setModal(false);
      cargar();
    } catch (err) {
      toast.error(mensajeError(err, 'Error al guardar el idioma'));
    } finally { setSaving(false); }
  };

  const activar = async (i) => {
    if (i.activo) return;
    if (!window.confirm(
      `¿Cambiar TODAS las descripciones del plan de cuentas a "${i.Idioma}"?\n\n` +
      'Esto afecta a todos los usuarios y a los módulos que muestran cuentas.')) return;
    setActivando(i.CodIdioma);
    try {
      await activarIdioma(i.CodIdioma);
      toast.success(`Idioma activo: ${i.Idioma}`);
      cargar();
    } catch (err) {
      toast.error(mensajeError(err, 'No se pudo activar el idioma'));
    } finally { setActivando(''); }
  };

  const eliminar = async (i) => {
    if (!window.confirm(`¿Eliminar el idioma "${i.CodIdioma} - ${i.Idioma}"?`)) return;
    try {
      await deleteIdioma(i.CodIdioma);
      toast.success('Idioma eliminado');
      cargar();
    } catch (err) {
      toast.error(mensajeError(err, 'No se pudo eliminar el idioma'));
    }
  };

  return (
    <MainLayout>
      <TopBar title="Idiomas" />
      <div className="p-4">
        <PageHeader title="Idiomas"
          subtitle={`${lista.length} idioma${lista.length === 1 ? '' : 's'} · activo: ${activo?.Idioma || 'ninguno'}`}>
          <button className="btn btn-success" onClick={abrirNuevo} disabled={!canAdd}>
            <i className="bi bi-plus-lg me-1"></i>Nuevo idioma
          </button>
        </PageHeader>

        <div className="alert alert-info border-0 small">
          <i className="bi bi-info-circle me-1"></i>
          El idioma activo define las descripciones que muestra el plan de cuentas
          para todos los usuarios. Al crear un idioma se copian las descripciones
          del español y luego se pueden editar desde el módulo Cuentas.
        </div>

        <div className="card border-0 shadow-sm">
          {loading ? (
            <div className="card-body"><Spinner /></div>
          ) : lista.length === 0 ? (
            <div className="card-body">
              <EmptyState icon="bi-translate"
                title="Sin idiomas"
                subtitle="Crea el primer idioma con el botón de arriba"
                action={canAdd && (
                  <button className="btn btn-success mt-2" onClick={abrirNuevo}>
                    <i className="bi bi-plus-lg me-1"></i>Crear ahora
                  </button>
                )} />
            </div>
          ) : (
            <div className="table-responsive">
              <table className="table table-hover table-sm mb-0 align-middle">
                <thead className="table-dark">
                  <tr>
                    <th>Código</th>
                    <th>Idioma</th>
                    <th className="text-center">Estado</th>
                    <th className="text-center">Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {lista.map(i => (
                    <tr key={i.CodIdioma} className={i.activo ? 'table-success' : ''}>
                      <td>
                        <span className="badge bg-dark fs-6 fw-normal font-monospace">
                          {i.CodIdioma}
                        </span>
                      </td>
                      <td className="fw-semibold">{i.Idioma}</td>
                      <td className="text-center">
                        {i.activo
                          ? <span className="badge bg-success">
                              <i className="bi bi-check-circle me-1"></i>Activo
                            </span>
                          : <span className="badge bg-secondary">Inactivo</span>}
                      </td>
                      <td className="text-center">
                        <div className="btn-group btn-group-sm">
                          <button className="btn btn-outline-success"
                            onClick={() => activar(i)} title="Activar idioma"
                            disabled={!canEdit || i.activo || activando === i.CodIdioma}>
                            {activando === i.CodIdioma
                              ? <span className="spinner-border spinner-border-sm"></span>
                              : <i className="bi bi-check2-circle"></i>}
                          </button>
                          <button className="btn btn-outline-primary"
                            onClick={() => abrirEditar(i)} title="Editar" disabled={!canEdit}>
                            <i className="bi bi-pencil"></i>
                          </button>
                          <button className="btn btn-outline-danger"
                            onClick={() => eliminar(i)} title="Eliminar"
                            disabled={!canDel || i.activo || i.CodIdioma === 'ES'}>
                            <i className="bi bi-trash"></i>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {modal && (
        <div className="modal d-block" style={{ background: 'rgba(0,0,0,0.5)' }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content shadow">
              <div className="modal-header bg-success text-white">
                <h5 className="modal-title">
                  <i className="bi bi-translate me-2"></i>
                  {editando ? 'Editar idioma' : 'Nuevo idioma'}
                </h5>
                <button className="btn-close btn-close-white"
                  onClick={() => setModal(false)}></button>
              </div>
              <form onSubmit={guardar}>
                <div className="modal-body">
                  <div className="row g-3">
                    <div className="col-4">
                      <label className="form-label small fw-semibold">
                        Código <span className="text-danger">*</span>
                      </label>
                      <input className="form-control font-monospace text-uppercase"
                        maxLength={3} value={form.CodIdioma} required
                        placeholder="Ej: EN"
                        disabled={!!editando}
                        onChange={e => setForm({ ...form, CodIdioma: e.target.value })} />
                      <div className="form-text">3 caracteres, único</div>
                    </div>
                    <div className="col-8">
                      <label className="form-label small fw-semibold">
                        Idioma <span className="text-danger">*</span>
                      </label>
                      <input className="form-control" maxLength={20} value={form.Idioma} required
                        placeholder="Nombre del idioma"
                        onChange={e => setForm({ ...form, Idioma: e.target.value })} />
                      <div className="form-text">Máximo 20 caracteres</div>
                    </div>
                  </div>
                  {!editando && (
                    <div className="alert alert-secondary border-0 small mt-3 mb-0">
                      <i className="bi bi-copy me-1"></i>
                      Al crear el idioma se copiarán las descripciones actuales del español.
                    </div>
                  )}
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-outline-secondary"
                    onClick={() => setModal(false)}>Cancelar</button>
                  <button type="submit" className="btn btn-success" disabled={saving}>
                    {saving ? 'Guardando...' : (editando ? 'Actualizar' : 'Crear')}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </MainLayout>
  );
}
