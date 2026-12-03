import API from './client';

export const getCuentasBancarias = (params) => API.get('/banking/cuentas/', { params });
export const analizarExtracto    = (data)   => API.post('/banking/importar/analizar/', data);

export const getReglas          = (params) => API.get('/banking/reglas/', { params });
export const createRegla        = (data)   => API.post('/banking/reglas/', data);
export const updateRegla        = (id, data) => API.patch(`/banking/reglas/${id}/`, data);
export const deleteRegla        = (id)     => API.delete(`/banking/reglas/${id}/`);

export const getCuentasContraparte = (params) => API.get('/banking/cuentas-contraparte/', { params });
export const createCuentaContraparte = (data) => API.post('/banking/cuentas-contraparte/', data);
