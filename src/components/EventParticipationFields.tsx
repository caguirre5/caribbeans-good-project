import type { ParticipationConfig } from '../utils/eventParticipation';
import '../styles/admin-forms.css';
import AdminFieldLabel from './AdminFieldLabel';
const localInput = (value: number | null) => {
  if (value == null) return '';
  const date = new Date(value); return new Date(value - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
export default function EventParticipationFields({ value, onChange, disabled, modeLocked = false, registrationOnly = false }: {
  value: ParticipationConfig; onChange: (config: ParticipationConfig) => void; disabled: boolean; modeLocked?: boolean; registrationOnly?: boolean;
}) {
  return <fieldset disabled={disabled} className="admin-form mt-5 min-w-0 border-t border-gray-200 pt-4" aria-labelledby="event-participation-heading">
    <h3 id="event-participation-heading" className="mb-3 text-sm font-semibold">Participation</h3>
    <div className="grid min-w-0 grid-cols-1 items-end gap-3 sm:grid-cols-2">
      <div className="space-y-1"><AdminFieldLabel htmlFor="event-participation-mode" label="Participation mode" help={registrationOnly ? 'Origin trips use Registration. Each account can request one place, with automatic confirmation or administrator approval.' : <>
        <p><strong>Information only:</strong> customers can read the event, with no interest or registration button.</p>
        <p><strong>Show interest:</strong> customers can express interest. It does not reserve a place.</p>
        <p><strong>Registration:</strong> customers request one place per account. Confirmation can be automatic or require administrator approval.</p>
        <p>Once an event has participant history, its mode cannot be changed.</p>
      </>} />
        <select id="event-participation-mode" value={value.mode} disabled={modeLocked || registrationOnly} aria-describedby={modeLocked ? 'event-mode-locked' : undefined}
          onChange={event => onChange({ ...value, mode: event.target.value as ParticipationConfig['mode'], isOpen: event.target.value !== 'none' })}>
          {!registrationOnly && <><option value="none">Information only</option><option value="interest">Show interest</option></>}<option value="registration">Registration</option>
        </select>
      </div>
      {value.mode !== 'none' && <div className="flex min-h-10 items-center gap-2">
        <input id="event-participation-open" type="checkbox" checked={value.isOpen} onChange={event => onChange({ ...value, isOpen: event.target.checked })} />
        <AdminFieldLabel htmlFor="event-participation-open" label={value.mode === 'registration' ? 'Accept registrations' : 'Accept expressions of interest'} />
      </div>}
    </div>
    {modeLocked && <p id="event-mode-locked" className="mt-2 text-xs text-gray-500">Participation mode locked / existing participant history</p>}
    {value.mode !== 'none' && <div className="mt-3 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
      {value.mode === 'registration' && <>
        <div className="space-y-1"><AdminFieldLabel htmlFor="event-registration-approval" label="Registration confirmation" help={<>
          <p><strong>Automatic confirmation:</strong> a successful registration immediately reserves one available place.</p>
          <p><strong>Administrator approval:</strong> the request stays pending until approved. Pending requests do not reserve places.</p>
          <p>Switching to automatic confirmation does not approve earlier pending requests.</p>
        </>} />
          <select id="event-registration-approval" value={value.approval} onChange={event => onChange({ ...value, approval: event.target.value as ParticipationConfig['approval'] })}>
            <option value="automatic">Automatic confirmation</option><option value="manual">Administrator approval</option>
          </select>
        </div>
        <div className="space-y-1"><AdminFieldLabel htmlFor="event-capacity" label="Total places" optional help="Leave blank for unlimited capacity. Only confirmed registrations use places; pending requests and expressions of interest do not. Cancelling a confirmed registration releases its place. There is no waiting list." />
          <input id="event-capacity" type="number" min={1} step={1} placeholder="Unlimited" value={value.capacity ?? ''} onChange={event => onChange({ ...value, capacity: event.target.value === '' ? null : Number(event.target.value) })} />
        </div>
      </>}
      <div className="space-y-1"><AdminFieldLabel htmlFor="event-registration-deadline" label={value.mode === 'registration' ? 'Registration closes' : 'Interest closes'} optional help="The last time new requests are accepted, in the time zone shown here. Leave blank to accept requests until the event starts. It cannot be later than the event start. Customers can still withdraw before the event begins." />
        <input id="event-registration-deadline" type="datetime-local" value={localInput(value.closesAtMs)} aria-describedby="event-deadline-zone"
          onChange={event => onChange({ ...value, closesAtMs: event.target.value ? new Date(event.target.value).getTime() : null })} />
      </div>
      <p id="event-deadline-zone" className="self-end pb-3 text-xs text-gray-500">Time zone / {Intl.DateTimeFormat().resolvedOptions().timeZone}</p>
    </div>}
  </fieldset>;
}
