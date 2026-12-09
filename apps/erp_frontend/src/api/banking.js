import API from './client';

export const getCuentasBancarias = (params) => API.get('/banking/cuentas/', { params });
export const analizarExtracto    = (data)   => API.post('/banking/importar/analizar/', data);

// Borradores de importación de extracto (guardados en la base de datos).
export const getBorradores      = (params) => API.get('/banking/borradores/', { params });
export const guardarBorrador    = (data)   => API.post('/banking/borradores/', data);
export const bloquearBorrador   = (data)   => API.post('/banking/borradores/bloquear/', data);
export const liberarBorrador    = (data)   => API.post('/banking/borradores/liberar/', data);
export const deleteBorrador     = (id)     => API.delete(`/banking/borradores/${id}/`);
export const exportarBorrador   = (data)   => API.post('/banking/borradores/exportar/', data);

export const getReglas          = (params) => API.get('/banking/reglas/', { params });
export const createRegla        = (data)   => API.post('/banking/reglas/', data);
export const updateRegla        = (id, data) => API.patch(`/banking/reglas/${id}/`, data);
export const deleteRegla        = (id)     => API.delete(`/banking/reglas/${id}/`);

export const getCuentasContraparte = (params) => API.get('/banking/cuentas-contraparte/', { params });
export const createCuentaContraparte = (data) => API.post('/banking/cuentas-contraparte/', data);
