import { useEffect, useId, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faChevronDown, faXmark } from '@fortawesome/free-solid-svg-icons';
import type { SampleContact } from '../utils/adminSamples';
import './SampleCustomerPicker.css';

type Props = {
  contacts: SampleContact[];
  selectedKey: string;
  onSelect: (contact: SampleContact) => void;
  onClear: () => void;
};

const SampleCustomerPicker = ({ contacts, selectedKey, onSelect, onClear }: Props) => {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(-1);
  const selected = contacts.find(contact => contact.key === selectedKey);
  const matches = contacts.filter(contact => `${contact.name} ${contact.email} ${contact.company}`.toLowerCase().includes(query.trim().toLowerCase()));
  const activeIndex = active >= 0 && matches.length ? Math.min(active, matches.length - 1) : -1;
  const close = () => { setOpen(false); setQuery(''); setActive(-1); };
  const choose = (contact: SampleContact) => { onSelect(contact); close(); };

  useEffect(() => {
    if (open && activeIndex >= 0) list.current?.children[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex, query]);

  return <div className="sample-customer-picker" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) close();
  }}>
    <label htmlFor={id}>Customer or previous contact</label>
    <div className="sample-customer-field">
      <input ref={input} id={id} type="text" role="combobox" autoComplete="off" aria-autocomplete="list"
        aria-expanded={open} aria-controls={`${id}-options`}
        aria-activedescendant={open && activeIndex >= 0 ? `${id}-option-${activeIndex}` : undefined}
        placeholder="Search by name, email or company"
        value={open ? query : selected ? `${selected.name} / ${selected.email}` : ''}
        onFocus={() => { setOpen(true); setQuery(''); setActive(-1); }}
        onClick={() => { if (!open) { setOpen(true); setQuery(''); setActive(-1); } }}
        onChange={event => { setQuery(event.target.value); setOpen(true); setActive(0); }}
        onKeyDown={event => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault(); setOpen(true);
            setActive(event.key === 'ArrowDown' ? (activeIndex + 1) % (matches.length || 1) :
              activeIndex <= 0 ? matches.length - 1 : activeIndex - 1);
          } else if (event.key === 'Enter') {
            event.preventDefault();
            if (open && activeIndex >= 0) choose(matches[activeIndex]);
            else { setOpen(true); setActive(matches.length ? 0 : -1); }
          } else if (event.key === 'Escape' && open) {
            event.preventDefault(); event.stopPropagation(); close();
          }
        }} />
      {selected ? <button type="button" className="sample-customer-clear" aria-label="Clear selected customer" title="Clear selected customer"
        onMouseDown={event => event.preventDefault()} onClick={() => { onClear(); input.current?.focus(); setOpen(true); setQuery(''); setActive(-1); }}>
        <FontAwesomeIcon icon={faXmark} />
      </button> : <FontAwesomeIcon icon={faChevronDown} className="sample-customer-chevron" aria-hidden="true" />}
    </div>
    {open && <ul ref={list} id={`${id}-options`} role="listbox" aria-label="Customers and previous contacts" className="sample-customer-options">
      {matches.map((contact, index) => <li key={contact.key} id={`${id}-option-${index}`} role="option"
        aria-selected={selectedKey === contact.key} className={`sample-customer-option${activeIndex === index ? ' is-active' : ''}`}
        onMouseDown={event => event.preventDefault()} onClick={() => choose(contact)}>
        <div className="sample-customer-option-heading"><span>{contact.name}</span><small>{contact.uid ? 'Registered' : 'Previous contact'}</small></div>
        <div className="sample-customer-option-details">{contact.email}{contact.company ? ` / ${contact.company}` : ''}</div>
      </li>)}
      {!matches.length && <li role="presentation" className="sample-customer-empty"><span role="status">No matching customers or contacts.</span></li>}
    </ul>}
  </div>;
};

export default SampleCustomerPicker;
