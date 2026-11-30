export default {
  async alCargar() {
    if (!appsmith.store.accessToken) return;
    await this.cargar();
    this.iniciarSondeo();
  },

  iniciarSondeo() {
    clearInterval('sondeoNotificaciones');
    if (!appsmith.store.accessToken) return;
    setInterval(() => Notificaciones.cargar(), 60000, 'sondeoNotificaciones');
  },

  detalle(query, porDefecto) {
    let data = query.data;
    if (typeof data === 'string') {
      try { data = JSON.parse(data); } catch (e) { data = null; }
    }
    return (data && data.detail) || porDefecto;
  },

  esCodigo(query, codigo) {
    return String(query.responseMeta?.statusCode || '').startsWith(String(codigo));
  },

  async ejecutar(query, params = {}) {
    try {
      return await query.run(params);
    } catch (e) {
      if (!this.esCodigo(query, 401)) throw e;
      const r = await RefreshQuery.run();
      await storeValue('accessToken', r.access_token);
      return await query.run(params);
    }
  },

  async cargar() {
    if (!appsmith.store.accessToken) {
      clearInterval('sondeoNotificaciones');
      return;
    }
    try {
      await this.ejecutar(NotificacionesQuery);
    } catch (e) {
      if (this.esCodigo(NotificacionesQuery, 401)) {
        clearInterval('sondeoNotificaciones');
      }
    }
  },

  datos() {
    let d = NotificacionesQuery.data;
    if (typeof d === 'string') {
      try { d = JSON.parse(d); } catch (e) { d = null; }
    }
    return d && Array.isArray(d.items) ? d : { items: [], unread_count: 0 };
  },

  cantidadNoLeidas() {
    return Number(this.datos().unread_count || 0);
  },

  etiquetaCampana() {
    const n = this.cantidadNoLeidas();
    if (n <= 0) return '';
    return n > 9 ? '9+' : String(n);
  },

  colorCampana() {
    return this.cantidadNoLeidas() > 0 ? '#DC2626' : '#475569';
  },

  fechaRelativa(iso) {
    if (!iso) return '';
    const seg = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
    if (seg < 60) return 'hace un momento';
    if (seg < 3600) return `hace ${Math.floor(seg / 60)} min`;
    if (seg < 86400) return `hace ${Math.floor(seg / 3600)} h`;
    if (seg < 604800) return `hace ${Math.floor(seg / 86400)} d`;
    return new Date(iso).toLocaleDateString('es-PE', { dateStyle: 'short' });
  },

  filas() {
    return (this.datos().items || []).map(n => ({
      id: n.id,
      ticket_id: n.ticket_id,
      read: Boolean(n.read),
      Estado: n.read ? 'Leída' : '● Nueva',
      Ticket: n.ticket_code || '—',
      Notificacion: n.body ? `${n.title} — ${n.body}` : n.title,
      Cuando: this.fechaRelativa(n.created_at),
    }));
  },

  async abrirModal() {
    await this.cargar();
    showModal(ModalNotificaciones.name);
  },

  async abrirNotificacion(fila) {
    const item = fila && fila.id ? fila : TablaNotificaciones.selectedRow;
    if (!item || !item.id) return;
    if (!item.read) {
      try {
        await this.ejecutar(MarcarLeidaQuery, { id: item.id });
        await this.cargar();
      } catch (e) {
        if (this.esCodigo(MarcarLeidaQuery, 401)) {
          return Sesion.expulsar('Tu sesión expiró. Vuelve a iniciar sesión.');
        }
      }
    }
    closeModal(ModalNotificaciones.name);
    if (item.ticket_id) {
      navigateTo('DetalleTicket', { ticketId: item.ticket_id }, 'SAME_WINDOW');
    }
  },

  async abrirPreferencias() {
    try { closeModal(ModalNotificaciones.name); } catch (e) { /* no estaba abierto */ }
    try {
      const prefs = await this.ejecutar(PreferenciasNotifQuery);
      await storeValue('notifPrefs', prefs);
    } catch (e) {
      if (this.esCodigo(PreferenciasNotifQuery, 401)) {
        return Sesion.expulsar('Tu sesión expiró. Vuelve a iniciar sesión.');
      }
      showAlert(this.detalle(PreferenciasNotifQuery, 'No pudimos cargar tus preferencias.'), 'warning');
    }
    showModal(ModalPreferencias.name);
  },

  prefInApp() {
    return (appsmith.store.notifPrefs?.notify_inapp ?? PreferenciasNotifQuery.data?.notify_inapp) !== false;
  },

  prefEmail() {
    return (appsmith.store.notifPrefs?.notify_email ?? PreferenciasNotifQuery.data?.notify_email) !== false;
  },

  async guardarPreferencias() {
    const body = {
      notify_inapp: Boolean(SwNotifInApp.isSwitchedOn),
      notify_email: Boolean(SwNotifEmail.isSwitchedOn),
    };
    try {
      const res = await this.ejecutar(GuardarPreferenciasQuery, { body });
      await storeValue('notifPrefs', res);
      showAlert('Preferencias de notificación actualizadas.', 'success');
      closeModal(ModalPreferencias.name);
    } catch (e) {
      if (this.esCodigo(GuardarPreferenciasQuery, 401)) {
        return Sesion.expulsar('Tu sesión expiró. Vuelve a iniciar sesión.');
      }
      showAlert(this.detalle(GuardarPreferenciasQuery, 'No pudimos guardar tus preferencias.'), 'error');
    }
  },
};