import React, { useState, useRef, useEffect } from 'react';
import type { Contact, Establishment } from '../types/crm';
import { ExternalLink, User as UserIcon, Printer, AlertTriangle } from 'lucide-react';
import { storageService } from '../services/storageService';
import { getQweekleClientUrl } from '../services/qweekleService';
import { SmartDateInput } from './SmartDateInput';
interface ProjectsTableViewProps {
  contacts: Contact[];
  onContactClick: (contact: Contact) => void;
  onRefresh: () => void;
}

const LocalInput: React.FC<{
  value: string;
  onChange: (val: string) => void;
  style?: React.CSSProperties;
}> = ({ value, onChange, style }) => {
  const [localValue, setLocalValue] = useState(value);
  useEffect(() => setLocalValue(value), [value]);
  return (
    <input
      type="text"
      value={localValue}
      onChange={e => setLocalValue(e.target.value)}
      onBlur={e => {
        if (localValue !== value) onChange(localValue);
        e.target.style.border = '1px solid transparent';
      }}
      onFocus={e => e.target.style.border = '1px solid var(--border)'}
      style={style}
    />
  );
};

const AutoResizingTextarea: React.FC<{
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
  style?: React.CSSProperties;
}> = ({ value, onChange, placeholder, style }) => {
  const [localValue, setLocalValue] = useState(value);
  const [expanded, setExpanded] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [isOverflowing, setIsOverflowing] = useState(false);

  useEffect(() => {
    setLocalValue(value);
  }, [value]);

  const calculateHeight = () => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      const scrollHeight = textareaRef.current.scrollHeight;
      if (scrollHeight > 50) {
        setIsOverflowing(true);
      } else {
        setIsOverflowing(false);
      }
      
      if (expanded || scrollHeight <= 50) {
        textareaRef.current.style.height = scrollHeight + 'px';
      } else {
        textareaRef.current.style.height = '50px';
      }
    }
  };

  useEffect(() => {
    calculateHeight();
  }, [localValue, expanded]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%' }}>
      <textarea
        ref={textareaRef}
        value={localValue}
        placeholder={placeholder}
        onChange={(e) => setLocalValue(e.target.value)}
        onBlur={(e) => {
          if (localValue !== value) {
            onChange(localValue);
          }
          e.target.style.border = '1px solid transparent';
        }}
        rows={1}
        style={{
          ...style,
          resize: 'none',
          overflow: expanded ? 'auto' : 'hidden',
          minHeight: '26px',
          lineHeight: '1.2',
          transition: 'height 0.2s ease'
        }}
        onFocus={e => { e.target.style.border='1px solid var(--border)'; }} 
      />
      {isOverflowing && (
        <button
          onClick={() => setExpanded(!expanded)}
          style={{
            background: 'none',
            border: 'none',
            color: 'var(--primary)',
            fontSize: '10px',
            cursor: 'pointer',
            padding: '2px 0',
            marginTop: '2px',
            textAlign: 'right',
            fontWeight: 600,
            textDecoration: 'underline'
          }}
        >
          {expanded ? 'Voir moins' : 'Voir plus'}
        </button>
      )}
    </div>
  );
};

const parseDateString = (dateStr: string) => {
  const matchFR = dateStr.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (matchFR) {
    return `${matchFR[3]}-${matchFR[2]}-${matchFR[1]}`;
  }
  return dateStr;
};

export const ProjectsTableView: React.FC<ProjectsTableViewProps> = ({ contacts, onContactClick, onRefresh }) => {
  const [filterEst, setFilterEst] = useState<Establishment | 'all'>('all');
  
  const users = storageService.getUsers();
  const getAssigneeName = (userId: string) => {
    const user = users.find(u => u.id === userId);
    return user ? user.username : 'Inconnu';
  };

  const filtered = contacts.filter(c => {
    if (filterEst === 'all') return true;
    const evEst = c.eventDetails?.establishment || 'a_determiner';
    return evEst === filterEst;
  });

  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 50;

  React.useEffect(() => {
    setCurrentPage(1);
  }, [contacts, filterEst]);

  const sortedFiltered = [...filtered].sort((a, b) => {
    const aType = a.eventDetails?.dateType || 'tbd';
    const bType = b.eventDetails?.dateType || 'tbd';
    const aDate = parseDateString(a.eventDetails?.dateValue || '');
    const bDate = parseDateString(b.eventDetails?.dateValue || '');

    // "TBD" at the top
    if (aType === 'tbd' && bType !== 'tbd') return -1;
    if (bType === 'tbd' && aType !== 'tbd') return 1;
    if (aType === 'tbd' && bType === 'tbd') return 0;
    
    // Compare dates chronologically (YYYY-MM-DD or YYYY-MM)
    if (aDate < bDate) return -1;
    if (aDate > bDate) return 1;
    return 0;
  });

  const handleInlineChange = (contactId: string, field: keyof NonNullable<Contact['eventDetails']>, value: string) => {
    const contact = contacts.find(c => c.id === contactId);
    if (!contact) return;
    
    let newEventDetails: any = {
      ...(contact.eventDetails || {}),
      [field]: value
    };

    if (field === 'dateValue') {
      if (value.trim() === '') {
        newEventDetails.dateType = 'tbd';
      } else if (!newEventDetails.dateType || newEventDetails.dateType === 'tbd') {
        newEventDetails.dateType = 'exact';
      }
    }

    const updated = {
      ...contact,
      eventDetails: newEventDetails
    };
    storageService.saveContact(updated);
    onRefresh(); // Trigger a re-render from App.tsx
  };

  const handleRootChange = (contactId: string, field: keyof Contact, value: string) => {
    const contact = contacts.find(c => c.id === contactId);
    if (!contact) return;
    const updated = { ...contact, [field]: value };
    storageService.saveContact(updated);
    onRefresh();
  };

  return (
    <div className="animate-fade-in" style={{ backgroundColor: '#FFF', borderRadius: 'var(--radius-md)', padding: '16px', boxShadow: 'var(--shadow-sm)' }}>
      <div style={{ marginBottom: '16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }} className="no-print">
        <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
          <span style={{ fontWeight: 600, fontSize: '13px' }}>Filtre Établissement :</span>
          <select className="input-field" style={{ width: '200px', padding: '6px' }} value={filterEst} onChange={(e) => setFilterEst(e.target.value as any)}>
            <option value="all">Tous</option>
            <option value="space_fun_games">Space Fun Games</option>
            <option value="share_and_fun">Share & Fun</option>
            <option value="a_determiner">À déterminer</option>
          </select>
        </div>
        <button onClick={() => window.print()} className="btn btn-primary btn-sm">
          <Printer size={14} /> Imprimer
        </button>
      </div>

      <div className="responsive-table-container" style={{ overflowX: 'auto', overflowY: 'auto', maxHeight: 'calc(100vh - 220px)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '1200px', fontSize: '12px' }}>
          <thead>
            <tr style={{ backgroundColor: '#F0F4F8', borderBottom: '2px solid #D0DCE5', textAlign: 'left' }}>
              <th className="no-print" style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F0F4F8', borderRight: '1px solid #D0DCE5', padding: '10px 6px', width: '70px', textAlign: 'center' }}>Action</th>
              <th style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F0F4F8', borderRight: '1px solid #D0DCE5', padding: '10px 6px', minWidth: '140px' }}>Client / Société</th>
              <th style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F0F4F8', borderRight: '1px solid #D0DCE5', padding: '10px 6px', width: '110px' }}>Établissement</th>
              <th style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F0F4F8', borderRight: '1px solid #D0DCE5', padding: '10px 6px', width: '100px' }}>Date</th>
              <th style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F0F4F8', borderRight: '1px solid #D0DCE5', padding: '10px 6px', width: '70px' }}>Personnes</th>
              <th style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F0F4F8', borderRight: '1px solid #D0DCE5', padding: '10px 6px', width: '70px' }}>Arrivée</th>
              <th style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F0F4F8', borderRight: '1px solid #D0DCE5', padding: '10px 6px', width: '70px' }}>Départ</th>
              <th style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F0F4F8', borderRight: '1px solid #D0DCE5', padding: '10px 6px', minWidth: '140px' }}>Activités</th>
              <th style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F0F4F8', borderRight: '1px solid #D0DCE5', padding: '10px 6px', minWidth: '120px' }}>Catering</th>
              <th style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F0F4F8', borderRight: '1px solid #D0DCE5', padding: '10px 6px', minWidth: '120px' }}>Boissons</th>
              <th style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F0F4F8', borderRight: '1px solid #D0DCE5', padding: '10px 6px', minWidth: '120px' }}>Matériel</th>
              <th style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F0F4F8', borderRight: '1px solid #D0DCE5', padding: '10px 6px', width: '100px' }}>Paiement</th>
              <th style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F0F4F8', borderRight: '1px solid #D0DCE5', padding: '10px 6px', width: '80px' }}>Devis (€)</th>
              <th style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F0F4F8', padding: '10px 6px', minWidth: '140px' }}>Relance</th>
            </tr>
          </thead>
          <tbody>
            {(() => {
              const displayedProjects = sortedFiltered.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);

              const rows: React.ReactNode[] = [];
              let currentMonth = '';

              displayedProjects.forEach(contact => {
                const ev = contact.eventDetails || {};
                let month = 'À déterminer';
                
                const parsedDate = parseDateString(ev.dateValue || '');
                if (ev.dateType !== 'tbd' && parsedDate) {
                  const match = parsedDate.match(/^(\d{4})-(\d{2})/);
                  if (match) {
                    const year = match[1];
                    const monthNum = match[2];
                    const dateObj = new Date(parseInt(year), parseInt(monthNum) - 1, 1);
                    const monthName = dateObj.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
                    month = monthName.charAt(0).toUpperCase() + monthName.slice(1);
                  }
                }

                if (month !== currentMonth) {
                  rows.push(
                    <tr key={`month-${month}`} style={{ backgroundColor: '#E2E8F0', borderBottom: '2px solid #CBD5E1' }}>
                      <td colSpan={14} style={{ padding: '8px 12px', fontWeight: 700, color: '#1E293B', fontSize: '13px' }}>
                        {month}
                      </td>
                    </tr>
                  );
                  currentMonth = month;
                }

                let isDeadlineUrgent = false;
                if (contact.deadline) {
                  const deadlineDate = new Date(contact.deadline);
                  deadlineDate.setHours(0, 0, 0, 0);
                  const today = new Date();
                  today.setHours(0, 0, 0, 0);
                  const diffDays = (deadlineDate.getTime() - today.getTime()) / (1000 * 3600 * 24);
                  if (diffDays <= 3) {
                    isDeadlineUrgent = true;
                  }
                }

                const hasUnpaidPastAlert = Boolean(contact.qweekleMeta?.unpaidPastQuoteAlert);

                rows.push(
                  <tr
                    key={contact.id}
                    style={{
                      borderBottom: '1px solid #ECE7DE',
                      backgroundColor: hasUnpaidPastAlert ? '#FEF2F2' : undefined,
                    }}
                  >
                  <td className="no-print" style={{ padding: '6px', borderRight: '1px solid #ECE7DE', textAlign: 'center' }}>
                    <button onClick={() => onContactClick(contact)} className="btn btn-secondary btn-sm" style={{ padding: '4px 6px', fontSize: '11px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                      <ExternalLink size={12} /> Fiche
                    </button>
                  </td>
                  <td style={{ padding: '6px', borderRight: '1px solid #ECE7DE', fontWeight: 600, color: 'var(--text-main)', lineHeight: 1.2 }}>
                    {contact.firstName} {contact.lastName}<br/>
                    <span style={{ fontSize: '10.5px', color: 'var(--text-muted)', fontWeight: 400 }}>{contact.company}</span>
                    {hasUnpaidPastAlert && (
                      <div
                        style={{
                          marginTop: '4px',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '3px',
                          fontSize: '9.5px',
                          fontWeight: 700,
                          color: '#B91C1C',
                          backgroundColor: '#FEE2E2',
                          border: '1px solid #FCA5A5',
                          padding: '2px 5px',
                          borderRadius: '6px',
                        }}
                        title={contact.qweekleMeta?.unpaidPastQuoteReason || 'Date passée : devis non facturé dans Qweekle'}
                      >
                        <AlertTriangle size={11} />
                        {contact.qweekleMeta?.orderStatus === 'proposal' ? 'Devis passé non facturé' : 'Passé · solde non facturé'}
                      </div>
                    )}
                    <div style={{ marginTop: '4px', display: 'flex', flexWrap: 'wrap', gap: '3px', alignItems: 'center' }}>
                      <div style={{ 
                        fontSize: '9px', 
                        fontWeight: 600, 
                        padding: '2px 5px', 
                        borderRadius: '12px',
                        display: 'inline-block',
                        backgroundColor: '#F0ECE4',
                        color: 'var(--text-main)',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        maxWidth: '120px'
                      }} title={contact.status}>
                        {contact.status}
                      </div>
                      {contact.qweekleMeta?.orderNumber && (() => {
                        const qUrl = getQweekleClientUrl(contact.qweekleMeta);
                        const badgeStyle: React.CSSProperties = {
                          fontSize: '9px',
                          fontWeight: 600,
                          padding: '1px 5px',
                          borderRadius: '8px',
                          backgroundColor: '#EEF2FF',
                          color: '#3730A3',
                          whiteSpace: 'nowrap',
                          textDecoration: 'none',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '2px',
                        };
                        return qUrl ? (
                          <a
                            href={qUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            style={{ ...badgeStyle, cursor: 'pointer', border: '1px solid #C7D2FE' }}
                            title={`Ouvrir dans Qweekle (${contact.qweekleMeta.orderNumber})`}
                          >
                            Qweekle #{contact.qweekleMeta.orderNumber} ↗
                          </a>
                        ) : (
                          <span style={badgeStyle} title={`Synchronisé depuis Qweekle (${contact.qweekleMeta.orderNumber})`}>
                            Qweekle #{contact.qweekleMeta.orderNumber}
                          </span>
                        );
                      })()}
                    </div>
                    <div style={{ fontSize: '10px', color: contact.assignedTo ? 'var(--primary)' : 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '3px', marginTop: '4px', fontWeight: 600 }}>
                      <UserIcon size={10} />
                      {contact.assignedTo ? getAssigneeName(contact.assignedTo) : 'Non attribué'}
                    </div>
                  </td>
                  <td style={{ padding: '6px', borderRight: '1px solid #ECE7DE' }}>
                    <select value={ev.establishment || 'a_determiner'} onChange={e => handleInlineChange(contact.id, 'establishment', e.target.value)} style={{ width: '100%', padding: '4px', border: '1px solid var(--border)', borderRadius: '4px', fontSize: '11px', backgroundColor: 'transparent' }}>
                      <option value="a_determiner">À déterminer</option>
                      <option value="space_fun_games">SFG</option>
                      <option value="share_and_fun">S&F</option>
                      <option value="les_deux">Les 2</option>
                    </select>
                  </td>
                  <td style={{ padding: '6px', borderRight: '1px solid #ECE7DE' }}>
                    <SmartDateInput 
                      commitOnBlurOnly
                      type={ev.dateType === 'month' ? 'month' : 'date'} 
                      value={parseDateString(ev.dateValue || '')} 
                      onChange={val => handleInlineChange(contact.id, 'dateValue', val)} 
                      style={{ width: '100%', padding: '4px', border: '1px solid transparent', borderRadius: '4px', fontSize: '12px', backgroundColor: 'transparent' }} 
                      onFocus={e => e.target.style.border='1px solid var(--border)'} 
                      onBlur={e => e.target.style.border='1px solid transparent'} 
                    />
                  </td>
                  <td style={{ padding: '6px', borderRight: '1px solid #ECE7DE' }}>
                    <LocalInput value={ev.guestCount || ''} onChange={val => handleInlineChange(contact.id, 'guestCount', val)} style={{ width: '100%', padding: '4px', border: '1px solid transparent', borderRadius: '4px', fontSize: '12px', backgroundColor: 'transparent', textAlign: 'center' }} />
                  </td>
                  <td style={{ padding: '6px', borderRight: '1px solid #ECE7DE' }}>
                    <LocalInput value={ev.arrivalTime || ''} onChange={val => handleInlineChange(contact.id, 'arrivalTime', val)} style={{ width: '100%', padding: '4px', border: '1px solid transparent', borderRadius: '4px', fontSize: '12px', backgroundColor: 'transparent', textAlign: 'center' }} />
                  </td>
                  <td style={{ padding: '6px', borderRight: '1px solid #ECE7DE' }}>
                    <LocalInput value={ev.departureTime || ''} onChange={val => handleInlineChange(contact.id, 'departureTime', val)} style={{ width: '100%', padding: '4px', border: '1px solid transparent', borderRadius: '4px', fontSize: '12px', backgroundColor: 'transparent', textAlign: 'center' }} />
                  </td>
                  <td style={{ padding: '6px', borderRight: '1px solid #ECE7DE' }}>
                    <AutoResizingTextarea value={ev.activities || ''} onChange={val => handleInlineChange(contact.id, 'activities', val)} style={{ width: '100%', padding: '4px', border: '1px solid transparent', borderRadius: '4px', fontSize: '11px', backgroundColor: 'transparent' }} />
                  </td>
                  <td style={{ padding: '6px', borderRight: '1px solid #ECE7DE' }}>
                    <AutoResizingTextarea value={ev.catering || ''} onChange={val => handleInlineChange(contact.id, 'catering', val)} style={{ width: '100%', padding: '4px', border: '1px solid transparent', borderRadius: '4px', fontSize: '11px', backgroundColor: 'transparent' }} />
                  </td>
                  <td style={{ padding: '6px', borderRight: '1px solid #ECE7DE' }}>
                    <AutoResizingTextarea value={ev.drinks || ''} onChange={val => handleInlineChange(contact.id, 'drinks', val)} style={{ width: '100%', padding: '4px', border: '1px solid transparent', borderRadius: '4px', fontSize: '11px', backgroundColor: 'transparent' }} />
                  </td>
                  <td style={{ padding: '6px', borderRight: '1px solid #ECE7DE' }}>
                    <AutoResizingTextarea value={ev.equipment || ''} onChange={val => handleInlineChange(contact.id, 'equipment', val)} style={{ width: '100%', padding: '4px', border: '1px solid transparent', borderRadius: '4px', fontSize: '11px', backgroundColor: 'transparent' }} />
                  </td>
                  <td style={{ padding: '6px', borderRight: '1px solid #ECE7DE' }}>
                    <AutoResizingTextarea value={ev.paymentStatus || ''} onChange={val => handleInlineChange(contact.id, 'paymentStatus', val)} style={{ width: '100%', padding: '4px', border: '1px solid transparent', borderRadius: '4px', fontSize: '11px', backgroundColor: 'transparent' }} />
                  </td>
                  <td style={{ padding: '6px', borderRight: '1px solid #ECE7DE' }}>
                    <LocalInput value={ev.quoteAmount || ''} onChange={val => handleInlineChange(contact.id, 'quoteAmount', val)} style={{ width: '100%', padding: '4px', border: '1px solid transparent', borderRadius: '4px', fontSize: '12px', backgroundColor: 'transparent', textAlign: 'right', fontWeight: 600 }} />
                  </td>
                  <td style={{ padding: '6px', borderRight: '1px solid #ECE7DE' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                      <SmartDateInput commitOnBlurOnly type="date" value={contact.deadline || ''} onChange={val => handleRootChange(contact.id, 'deadline', val)} style={{ width: '100%', padding: '4px', border: '1px solid transparent', borderRadius: '4px', fontSize: '11px', backgroundColor: isDeadlineUrgent ? '#FEE2E2' : 'transparent', color: isDeadlineUrgent ? '#DC2626' : 'var(--text-main)', fontWeight: isDeadlineUrgent ? 'bold' : 'normal' }} onFocus={e => e.target.style.border='1px solid var(--border)'} onBlur={e => e.target.style.border='1px solid transparent'} />
                      <AutoResizingTextarea value={ev.followUpComment || ''} onChange={val => handleInlineChange(contact.id, 'followUpComment', val)} placeholder="Commentaire..." style={{ width: '100%', padding: '4px', border: '1px solid transparent', borderRadius: '4px', fontSize: '11px', backgroundColor: 'transparent' }} />
                    </div>
                  </td>
                </tr>
                );
              });
              
              if (sortedFiltered.length === 0) {
                rows.push(
                  <tr key="empty">
                    <td colSpan={14} style={{ textAlign: 'center', padding: '30px', color: 'var(--text-muted)', fontStyle: 'italic' }}>
                      Aucun projet correspondant trouvé.
                    </td>
                  </tr>
                );
              }
              
              return rows;
            })()}
          </tbody>
        </table>
      </div>

      {/* Pagination Controls */}
      {Math.ceil(sortedFiltered.length / itemsPerPage) > 1 && (
        <div className="no-print" style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '15px', marginTop: '16px', padding: '10px 0' }}>
          <button
            className="btn btn-secondary btn-sm"
            onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
            disabled={currentPage === 1}
            style={{ padding: '6px 12px', opacity: currentPage === 1 ? 0.5 : 1 }}
          >
            Précédent
          </button>
          <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-main)' }}>
            Page {currentPage} sur {Math.ceil(sortedFiltered.length / itemsPerPage)}
          </span>
          <button
            className="btn btn-secondary btn-sm"
            onClick={() => setCurrentPage(prev => Math.min(prev + 1, Math.ceil(sortedFiltered.length / itemsPerPage)))}
            disabled={currentPage === Math.ceil(sortedFiltered.length / itemsPerPage)}
            style={{ padding: '6px 12px', opacity: currentPage === Math.ceil(sortedFiltered.length / itemsPerPage) ? 0.5 : 1 }}
          >
            Suivant
          </button>
        </div>
      )}
    </div>
  );
};
