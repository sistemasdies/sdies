import API from './client';

// Tipos de evento
export const getTiposEvento   = (params) => API.get('/agenda/tipos-evento/', { params });
export const createTipoEvento = (data)   => API.post('/agenda/tipos-evento/', data);
export const updateTipoEvento = (id, d)  => API.put(`/agenda/tipos-evento/${id}/`, d);
export const deleteTipoEvento = (id)     => API.delete(`/agenda/tipos-evento/${id}/`);

// Eventos
export const getEventos      = (params) => API.get('/agenda/eventos/', { params });
export const getEventosRango = (params) => API.get('/agenda/eventos/rango/', { params });
export const createEvento    = (data)   => API.post('/agenda/eventos/', data);
export const updateEvento    = (id, d)  => API.put(`/agenda/eventos/${id}/`, d);
export const patchEvento     = (id, d)  => API.patch(`/agenda/eventos/${id}/`, d);
export const deleteEvento    = (id)     => API.delete(`/agenda/eventos/${id}/`);
export const moverEvento     = (id, d)  => API.post(`/agenda/eventos/${id}/mover/`, d);
export const duplicarEvento  = (id, d)  => API.post(`/agenda/eventos/${id}/duplicar/`, d);
export const recolorearEventos = (data) => API.post('/agenda/eventos/recolorear/', data);
export const bloquearMasivoEventos = (data) => API.post('/agenda/eventos/bloquear-masivo/', data);
