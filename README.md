# CulturIA

CulturIA es una aplicación web para descubrir actividades culturales en Sevilla y organizar una visita. Se ha desarrollado como proyecto académico de Interacción Persona-Ordenador (HCI) para estudiar la navegación, la comprensión de la información y la accesibilidad en móvil y escritorio.

[Acceder a CulturIA en GitHub Pages](https://joseluisortizllorca.github.io/CulturIA/)

## Cómo explorar la aplicación

1. En **Descubrir**, elige un catálogo. Puedes buscar por texto, categoría, fecha o zona y abrir el detalle de una actividad. El mapa ofrece un listado equivalente. Puedes seleccionar una zona sin compartir tu ubicación.
2. Guarda eventos con el corazón y consulta la lista en **Mi espacio**. Allí también puedes gestionar tu agenda, exportar actividades en formato iCalendar y ajustar tus preferencias.
3. En **Planificar**, configura un horario, un presupuesto y tus intereses para comparar propuestas. La búsqueda por disponibilidad permite encontrar una actividad individual. Las recomendaciones se calculan localmente mediante reglas.
4. En **Ajustes**, cambia el tema visual o prepara la demostración para usarla sin conexión.

**Todas las reservas son simulaciones.** No se compran entradas, no se realizan pagos y no se reservan plazas reales.

## Catálogos, alcance y privacidad

- **Demostración** contiene diez actividades ficticias con fechas de referencia fijas y dibujos generados con IA. Es el recorrido recomendado para probar la aplicación de forma reproducible.
- **Eventos reales** es una selección fechada de información pública de Sevilla. Las actividades pueden haber vencido y el listado puede quedar vacío. Consulta siempre las condiciones del organizador. Las cabeceras son ilustraciones de categoría. Las coordenadas de los recintos son aproximadas.
- Los datos personales de uso se conservan en el navegador cuando se activa el almacenamiento correspondiente. No se sincronizan entre dispositivos, perfiles o direcciones. Los borradores temporales se pierden al cerrar. La ubicación es opcional, se usa en memoria y no se añade a las consultas cartográficas. Al solicitar el mapa se descargan teselas del IGN, que recibe las solicitudes de red.
- Se han previsto controles con etiquetas, manejo por teclado, foco visible, temas claro y oscuro y adaptación de la ficha al ancho disponible. La evaluación ha sido parcial y no acredita conformidad completa con WCAG 2.1 AA.

## Ejecución local e instalación

Desde la raíz del proyecto, con Python 3 disponible, ejecuta:

```sh
python -m http.server 8000 --bind 127.0.0.1
```

Abre [la aplicación local](http://127.0.0.1:8000/). No requiere compilación. Para detener el servidor, pulsa Ctrl+C. El acceso desde una IP mediante HTTP limita la exportación, la ubicación automática y el uso sin conexión.

En HTTPS o localhost, abre Ajustes y selecciona **Preparar demostración**. Espera al aviso y vuelve a abrir la aplicación. Si el navegador admite instalación, utiliza su opción de instalar. Sin conexión puedes consultar la demo preparada, abrir fichas y usar guardados locales. Los eventos reales, la cartografía, los datos de reserva y el escenario de ensayo quedan fuera de la caché. Si hay una actualización preparada, termina tus borradores y cierra todas las pestañas y ventanas de la aplicación antes de abrirla de nuevo.

## Estructura técnica

HTML, CSS, módulos JavaScript, almacenamiento local, manifiesto web, Service Worker y Cache Storage.

- `index.html` contiene las vistas y los controles.
- `css/` define los estilos y la distribución adaptable.
- `js/` contiene navegación, estado, catálogos, mapa, planificación, agenda, preferencias y reservas.
- `data/` reúne los catálogos y los escenarios locales.
- `assets/`, `vendor/` y `licencias/` contienen imágenes, fuentes, iconos, Leaflet y avisos de terceros.
- `manifest.webmanifest`, `service-worker.js` y `pwa-inventory.js` definen la instalación y la caché versionada.

## Créditos

- Junta de Andalucía. [Agenda de eventos](https://www.juntadeandalucia.es/datosabiertos/portal/dataset/agenda-de-eventos-organizados-por-la-junta-de-andalucia), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.es). [Programación de Navidad 2026](https://www.juntadeandalucia.es/organismos/culturapatrimoniohistoricoydeporte/areas/cultura/museos-arte/programacion-actividades/paginas/programacion-navidad-2026.html), [condiciones del portal](https://www.juntadeandalucia.es/informacion/legal.html) y [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/deed.es). Selección y normalización de datos, categorías y horarios. Fuentes por evento en el catálogo real.
- CartoCiudad y Mapa Base de España, IGNBaseSimplificado © IGN, CC BY 4.0 scne.es. [Condiciones de uso](https://www.ign.es/resources/licencia/Condiciones_licenciaUso_IGN.pdf). [Leaflet 1.9.4](vendor/leaflet-1.9.4/LICENSE) con licencia BSD-2-Clause.
- Iconos [Lucide](licencias/Lucide-0.468.0-ISC.txt) y [Feather](licencias/Feather-MIT.txt). Tipografías [Fraunces](licencias/Fraunces-OFL.txt) e [Inter](licencias/Inter-4.1-OFL.txt) bajo SIL Open Font License.
- Las ilustraciones de demostración proceden del diseño de CulturIA y se identifican como contenido generado con IA. Las licencias de los recursos externos se aplican únicamente a esos recursos.
