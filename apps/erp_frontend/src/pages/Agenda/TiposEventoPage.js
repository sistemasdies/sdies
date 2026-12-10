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
import { ICONOS_BOOTSTRAP, ICONOS_POR_CATEGORIA } from './iconosBootstrap';
import toast from 'react-hot-toast';

const PAGE_SIZE = 100;
const MAX_ICONOS_MOSTRADOS = 200;

const FORM_VACIO = { nombre: '', color: '#0d6efd', icono: '' };

const COLORES = [
  '#0d6efd', '#198754', '#dc3545', '#fd7e14', '#6f42c1', '#0dcaf0',
  '#d63384', '#212529', '#ffc107', '#20c997', '#6610f2', '#e83e8c',
  '#00bcd4', '#4caf50', '#ff5722', '#9c27b0', '#795548', '#607d8b',
  '#3f51b5', '#8bc34a', '#ff9800', '#00acc1', '#c2185b', '#7b1fa2',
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
  const [busquedaIcono, setBusquedaIcono] = useState('');
  const [categoriaIcono, setCategoriaIcono] = useState('todos');

  // Íconos a mostrar: los de la categoría (o todos) filtrados por búsqueda.
  const qIcono = busquedaIcono.trim().toLowerCase();
  const baseIconos = categoriaIcono === 'todos'
    ? ICONOS_BOOTSTRAP
    : (ICONOS_POR_CATEGORIA.find(c => c.titulo === categoriaIcono)?.iconos || []);
  const resultadosIcono = qIcono
    ? baseIconos.filter(ic => ic.slice(3).includes(qIcono))
    : baseIconos;
  const iconosVisibles = qIcono
    ? resultadosIcono.slice(0, MAX_ICONOS_MOSTRADOS)
    : resultadosIcono;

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
    setBusquedaIcono('');
    setCategoriaIcono('todos');
    setModal(true);
  };

  const abrirEditar = (t) => {
    setEditando(t);
    setForm({ nombre: t.nombre || '', color: t.color || '#0d6efd', icono: t.icono || '' });
    setBusquedaIcono('');
    setCategoriaIcono('todos');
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
          <div className="modal-dialog modal-dialog-centered modal-lg">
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
                    <div className="col-12 col-md-4">
                      <label className="form-label small fw-semibold">
                        Nombre <span className="text-danger">*</span>
                      </label>
                      <input className="form-control" maxLength={30} value={form.nombre} required
                        placeholder="Ej: Culto, Oración, Vigilia…"
                        onChange={e => setForm({ ...form, nombre: e.target.value })} />
                    </div>
                    <div className="col-12 col-md-8">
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
                      <div className="row g-2 mb-2">
                        <div className="col-12 col-md-5">
                          <select className="form-select form-select-sm" value={categoriaIcono}
                            onChange={e => setCategoriaIcono(e.target.value)}>
                            <option value="todos">Todos ({ICONOS_BOOTSTRAP.length})</option>
                            {ICONOS_POR_CATEGORIA.map(c => (
                              <option key={c.titulo} value={c.titulo}>{c.titulo} ({c.iconos.length})</option>
                            ))}
                          </select>
                        </div>
                        <div className="col-12 col-md-7">
                          <div className="input-group input-group-sm">
                            <span className="input-group-text"><i className="bi bi-search"></i></span>
                            <input className="form-control" value={busquedaIcono}
                              placeholder="Buscar dentro de la categoría…"
                              onChange={e => setBusquedaIcono(e.target.value)} />
                            {busquedaIcono && (
                              <button type="button" className="btn btn-outline-secondary"
                                onClick={() => setBusquedaIcono('')}>
                                <i className="bi bi-x-lg"></i>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="border rounded p-2 bg-light" style={{ maxHeight: 220, overflowY: 'auto' }}>
                        {iconosVisibles.length === 0 ? (
                          <div className="small text-muted text-center py-3">
                            Sin resultados para "{busquedaIcono.trim()}".
                          </div>
                        ) : (
                          <div className="d-flex flex-wrap gap-1">
                            {iconosVisibles.map(ic => (
                              <button key={ic} type="button"
                                className={`btn btn-sm p-1 ${form.icono === ic ? 'btn-success' : 'btn-outline-secondary'}`}
                                title={ic}
                                onClick={() => setForm({ ...form, icono: ic })}>
                                <i className={`bi ${ic}`} style={{ fontSize: '1.1rem' }}></i>
                              </button>
                            ))}
                          </div>
                        )}
                        {qIcono && resultadosIcono.length > MAX_ICONOS_MOSTRADOS && (
                          <div className="small text-muted mt-1">
                            Mostrando {MAX_ICONOS_MOSTRADOS} de {resultadosIcono.length} — refina la búsqueda.
                          </div>
                        )}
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
