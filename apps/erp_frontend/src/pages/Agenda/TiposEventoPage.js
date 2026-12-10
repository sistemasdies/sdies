import { useEffect, useState, useCallback } from 'react';
import MainLayout from '../../components/layout/MainLayout';
import TopBar from '../../components/layout/TopBar';
import PageHeader from '../../components/common/PageHeader';
import Spinner from '../../components/common/Spinner';
import EmptyState from '../../components/common/EmptyState';
import { usePerm } from '../../hooks/usePerm';
import {
  getTiposEvento, createTipoEvento, updateTipoEvento, deleteTipoEvento,
} from '../../api/agenda';
import toast from 'react-hot-toast';

const PAGE_SIZE = 100;

const FORM_VACIO = { nombre: '', color: '#0d6efd', icono: '' };

const COLORES = [
  '#0d6efd', '#198754', '#dc3545', '#fd7e14', '#6f42c1', '#0dcaf0',
  '#d63384', '#212529', '#ffc107', '#20c997', '#6610f2', '#e83e8c',
  '#00bcd4', '#4caf50', '#ff5722', '#9c27b0', '#795548', '#607d8b',
  '#3f51b5', '#8bc34a', '#ff9800', '#00acc1', '#c2185b', '#7b1fa2',
];

const ICONOS = [
  'bi-people', 'bi-people-fill', 'bi-person-hearts', 'bi-heart', 'bi-heart-fill',
  'bi-music-note', 'bi-music-note-beamed', 'bi-mic', 'bi-moon-stars', 'bi-moon',
  'bi-fire', 'bi-sun', 'bi-tree', 'bi-flower1', 'bi-house-door', 'bi-house-heart',
  'bi-book', 'bi-journal-bookmark', 'bi-megaphone', 'bi-flag', 'bi-flag-fill',
  'bi-star', 'bi-star-fill', 'bi-gift', 'bi-egg-fried', 'bi-cup-hot',
  'bi-globe', 'bi-globe-americas', 'bi-crosshair', 'bi-hospital', 'bi-basket',
  'bi-chat-heart', 'bi-hand-thumbs-up', 'bi-lightbulb', 'bi-briefcase', 'bi-camera-video',
];

const mensajeError = (err, porDefecto) =>
  err?.response?.data?.detail
  || err?.response?.data?.nombre?.[0]
  || porDefecto;

export default function TiposEventoPage() {
  const { canAdd, canEdit, canDel } = usePerm(window.location.pathname);

  const [lista, setLista] = useState([]);
  const [loading, setLoading] = useState(true);

  const [modal, setModal] = useState(false);
  const [form, setForm] = useState(FORM_VACIO);
  const [editando, setEditando] = useState(null);
  const [saving, setSaving] = useState(false);

  const cargar = useCallback(() => {
    setLoading(true);
    getTiposEvento({ page_size: PAGE_SIZE })
      .then(r => setLista(r.data.results || r.data || []))
      .catch(() => toast.error('No se pudieron cargar los tipos de evento'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { cargar(); }, [cargar]);

  const abrirNuevo = () => {
    setEditando(null);
    setForm(FORM_VACIO);
    setModal(true);
  };

  const abrirEditar = (t) => {
    setEditando(t);
    setForm({ nombre: t.nombre || '', color: t.color || '#0d6efd', icono: t.icono || '' });
    setModal(true);
  };

  const guardar = async (ev) => {
    ev.preventDefault();
    setSaving(true);
    try {
      const payload = {
        nombre: form.nombre.trim(),
        color: form.color.trim() || '#0d6efd',
        icono: form.icono.trim(),
      };
      if (editando) {
        await updateTipoEvento(editando.id, payload);
        toast.success('Tipo de evento actualizado');
      } else {
        await createTipoEvento(payload);
        toast.success('Tipo de evento creado');
      }
      setModal(false);
      cargar();
    } catch (err) {
      toast.error(mensajeError(err, 'Error al guardar el tipo de evento'));
    } finally { setSaving(false); }
  };

  const eliminar = async (t) => {
    if (!window.confirm(`¿Eliminar el tipo de evento "${t.nombre}"?`)) return;
    try {
      await deleteTipoEvento(t.id);
      toast.success('Tipo de evento eliminado');
      cargar();
    } catch (err) {
      toast.error(mensajeError(err, 'No se pudo eliminar el tipo de evento'));
    }
  };

  return (
    <MainLayout>
      <TopBar title="Tipos de Evento" />
      <div className="p-4">
        <PageHeader title="Tipos de Evento"
          subtitle="Tipos de evento para la agenda: culto, oración, vigilia, campamento, etc.">
          <button className="btn btn-success" onClick={abrirNuevo} disabled={!canAdd}>
            <i className="bi bi-plus-lg me-1"></i>Nuevo tipo
          </button>
        </PageHeader>

        <div className="card border-0 shadow-sm">
          {loading ? (
            <div className="card-body"><Spinner /></div>
          ) : lista.length === 0 ? (
            <div className="card-body">
              <EmptyState icon="bi-calendar2-event"
                title="Sin tipos de evento"
                subtitle="Crea el primer tipo (Culto, Oración, Vigilia…)"
                action={(
                  <button className="btn btn-success mt-2" onClick={abrirNuevo} disabled={!canAdd}>
                    <i className="bi bi-plus-lg me-1"></i>Crear ahora
                  </button>
                )} />
            </div>
          ) : (
            <div className="table-responsive">
              <table className="table table-hover table-sm mb-0 align-middle">
                <thead className="table-dark">
                  <tr>
                    <th>Vista previa</th>
                    <th>Nombre</th>
                    <th>Color</th>
                    <th>Ícono</th>
                    <th className="text-center">Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {lista.map(t => (
                    <tr key={t.id}>
                      <td>
                        <span className="badge" style={{ background: t.color, color: '#fff' }}>
                          {t.nombre}
                        </span>
                      </td>
                      <td className="fw-semibold">{t.nombre}</td>
                      <td>
                        <span className="badge bg-light text-dark font-monospace border">{t.color}</span>
                      </td>
                      <td>
                        {t.icono
                          ? <i className={`bi ${t.icono}`} style={{ color: t.color }}></i>
                          : '—'}
                      </td>
                      <td className="text-center">
                        <div className="btn-group btn-group-sm">
                          <button className="btn btn-outline-primary"
                            onClick={() => abrirEditar(t)} title="Editar" disabled={!canEdit}>
                            <i className="bi bi-pencil"></i>
                          </button>
                          <button className="btn btn-outline-danger"
                            onClick={() => eliminar(t)} title="Eliminar" disabled={!canDel}>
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
        <div className="modal d-block" style={{ background: 'rgba(0,0,0,0.5)', zIndex: 1060 }}
          onClick={e => { if (e.target === e.currentTarget) setModal(false); }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content shadow">
              <div className="modal-header bg-success text-white">
                <h5 className="modal-title">
                  <i className="bi bi-calendar2-event me-2"></i>
                  {editando ? 'Editar tipo de evento' : 'Nuevo tipo de evento'}
                </h5>
                <button className="btn-close btn-close-white" onClick={() => setModal(false)}></button>
              </div>
              <form onSubmit={guardar}>
                <div className="modal-body">
                  <div className="row g-3">
                    <div className="col-12">
                      <label className="form-label small fw-semibold">
                        Nombre <span className="text-danger">*</span>
                      </label>
                      <input className="form-control" maxLength={30} value={form.nombre} required
                        placeholder="Ej: Culto, Oración, Vigilia…"
                        onChange={e => setForm({ ...form, nombre: e.target.value })} />
                    </div>
                    <div className="col-12">
                      <label className="form-label small fw-semibold">Color</label>
                      <div className="d-flex align-items-center gap-2 flex-wrap">
                        {COLORES.map(c => (
                          <button key={c} type="button"
                            className="btn btn-sm rounded-circle p-0 border"
                            style={{ width: 28, height: 28, background: c,
                                     boxShadow: form.color === c ? '0 0 0 3px rgba(0,0,0,0.25)' : 'none' }}
                            onClick={() => setForm({ ...form, color: c })} />
                        ))}
                        <input type="color" value={form.color} style={{ width: 40, height: 30 }}
                          onChange={e => setForm({ ...form, color: e.target.value })} />
                      </div>
                    </div>
                    <div className="col-12">
                      <label className="form-label small fw-semibold">Ícono</label>
                      <div className="border rounded p-2 bg-light" style={{ maxHeight: 160, overflowY: 'auto' }}>
                        <div className="d-flex flex-wrap gap-1">
                          {ICONOS.map(ic => (
                            <button key={ic} type="button"
                              className={`btn btn-sm p-1 ${form.icono === ic ? 'btn-success' : 'btn-outline-secondary'}`}
                              title={ic}
                              onClick={() => setForm({ ...form, icono: ic })}>
                              <i className={`bi ${ic}`} style={{ fontSize: '1.1rem' }}></i>
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="d-flex align-items-center gap-2 mt-1">
                        <input className="form-control form-control-sm font-monospace" maxLength={40}
                          value={form.icono} placeholder="o escribe el nombre (bi-...)"
                          onChange={e => setForm({ ...form, icono: e.target.value })} />
                        {form.icono && <i className={`bi ${form.icono}`} style={{ color: form.color, fontSize: '1.3rem' }}></i>}
                      </div>
                    </div>
                  </div>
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
