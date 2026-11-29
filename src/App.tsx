import React, { useState, useEffect } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { storageService } from './services/storageService';
import { qweekleService } from './services/qweekleService';
import type { QweekleSyncSummary } from './services/qweekleService';
import type { Contact, EmailTemplate } from './types/crm';
import { Shield } from 'lucide-react';

// Components
import { Header } from './components/Header';
import { ContactFilters } from './components/ContactFilters';
import type { FilterState } from './components/ContactFilters';
import { ContactList } from './components/ContactList';
import { ContactCardModal } from './components/ContactCardModal';
import { ReturnPromptModal } from './components/ReturnPromptModal';
import { ImportModal } from './components/ImportModal';
import { LoginModal } from './components/LoginModal';
import { NewContactModal } from './components/NewContactModal';
import { VersionChecker } from './components/VersionChecker';
import { ProjectsTableView } from './components/ProjectsTableView';

import { ReportsView } from './components/ReportsView';
import { SettingsView } from './components/SettingsView';
import { EmailTemplatePickerModal } from './components/EmailTemplatePickerModal';

const AppContent: React.FC = () => {
  const { currentUser } = useAuth();

  const [contacts, setContacts] = useState<Contact[]>([]);
  const [currentTab, setCurrentTab] = useState<'contacts' | 'reports' | 'settings'>('contacts');
  const [activeContactCategory, setActiveContactCategory] = useState<'prospect' | 'project' | 'qweekle' | null>(null);
  const [qweekleShowPast, setQweekleShowPast] = useState<boolean>(false);
  
  // Filter state
  const [filters, setFilters] = useState<FilterState>({
    search: '',
    establishment: 'all',
    type: 'all',
    status: 'all',
    tag: 'all',
    urgency: 'all',
    assignedTo: 'all'
  });

  // Modals state
  const [isLoginOpen, setIsLoginOpen] = useState<boolean>(false);
  const [isImportOpen, setIsImportOpen] = useState<boolean>(false);
  const [isNewContactOpen, setIsNewContactOpen] = useState<boolean>(false);
  const [selectedContact, setSelectedContact] = useState<Contact | null>(null);
  const [emailPickerContact, setEmailPickerContact] = useState<Contact | null>(null);
  const [emailPickerTemplateId, setEmailPickerTemplateId] = useState<string | null>(null);

  // Qweekle Sync state
  const [isQweekleSyncing, setIsQweekleSyncing] = useState<boolean>(false);
  const [qweekleSummary, setQweekleSummary] = useState<QweekleSyncSummary | null>(null);

  const handleSyncQweekle = async () => {
    const res = await qweekleService.syncAll();
    setQweekleSummary(res);
    loadContacts();
  };

  // Load and refresh contacts from storage
  const loadContacts = () => {
    const data = storageService.getContacts();
    setContacts(data);
    if (selectedContact) {
      const refreshed = storageService.getContactById(selectedContact.id);
      setSelectedContact(refreshed || null);
    }
  };

  useEffect(() => {
    loadContacts();

    // Listen to data updates across tabs/components
    const handleStorageUpdate = () => {
      loadContacts();
    };

    // Prevent Backspace from navigating back in history when not in an input
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Backspace') {
        const target = e.target as HTMLElement;
        const isInput = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable;
        if (!isInput) {
          e.preventDefault();
        }
      }
    };

    window.addEventListener('crm_data_updated', handleStorageUpdate);
    window.addEventListener('keydown', handleKeyDown);

    const handleQweekleState = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail?.syncing !== undefined) setIsQweekleSyncing(detail.syncing);
      if (detail?.summary) setQweekleSummary(detail.summary);
    };
    window.addEventListener('qweekle_sync_state', handleQweekleState);

    return () => {
      window.removeEventListener('crm_data_updated', handleStorageUpdate);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('qweekle_sync_state', handleQweekleState);
    };
  }, []);

  useEffect(() => {
    if (!currentUser) return;
    // Wait briefly so initial local/cloud seed finishes first, then run Qweekle sync
    const initTimer = setTimeout(() => {
      qweekleService.syncAll().then(res => {
        setQweekleSummary(res);
        loadContacts();
      });
      qweekleService.startAutoSync(120000);
    }, 1500);

    return () => {
      clearTimeout(initTimer);
      qweekleService.stopAutoSync();
    };
  }, [currentUser?.id]);

  // Compute filtered contacts
  const filteredContacts = contacts.filter((c) => {
    // Category
    if (activeContactCategory === 'qweekle') {
      if (!c.qweekleMeta) return false;
      if (!qweekleShowPast && storageService.getStatusCategory(c.status) !== 'project') return false;
    } else if (activeContactCategory) {
      const cat = storageService.getStatusCategory(c.status);
      if (cat !== activeContactCategory) return false;
    }

    // Search query
    if (filters.search) {
      const q = filters.search.toLowerCase();
      const matchName = `${c.firstName} ${c.lastName}`.toLowerCase().includes(q) || `${c.lastName} ${c.firstName}`.toLowerCase().includes(q);
      const matchCompany = c.company?.toLowerCase().includes(q);
      const matchPhone = c.phone?.includes(q);
      const matchEmail = c.email?.toLowerCase().includes(q);
      if (!matchName && !matchCompany && !matchPhone && !matchEmail) return false;
    }

    // Establishment
    if (filters.establishment !== 'all') {
      if (c.establishment !== filters.establishment && c.establishment !== 'les_deux') return false;
    }

    // Type
    if (filters.type !== 'all') {
      const contactTypes = (c.type || '').split(',').map(t => t.trim());
      if (!contactTypes.includes(filters.type) && c.type !== filters.type) return false;
    }

    // Status
    if (filters.status !== 'all') {
      if (c.status !== filters.status) return false;
    }

    // Tag
    if (filters.tag && filters.tag !== 'all') {
      if (!c.tags || !c.tags.includes(filters.tag)) return false;
    }

    // Urgency deadline
    if (filters.urgency !== 'all') {
      const today = new Date().toISOString().split('T')[0];
      if (filters.urgency === 'none') {
        if (c.deadline) return false;
      } else if (filters.urgency === 'late') {
        if (!c.deadline || c.deadline >= today) return false;
      } else if (filters.urgency === 'today') {
        if (c.deadline !== today) return false;
      } else if (filters.urgency === 'future') {
        if (!c.deadline || c.deadline <= today) return false;
      }
    }

    if (filters.assignedTo && filters.assignedTo !== 'all') {
      if (c.assignedTo !== filters.assignedTo) return false;
    }

    return true;
  });

  // Action Handlers
  const handleInitiateCall = (contact: Contact, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!contact.phone) {
      alert(`Aucun numéro de téléphone enregistré pour ${contact.firstName} ${contact.lastName}.`);
      return;
    }

    // Record pending communication for magic return prompt
    storageService.setPendingCommunication(contact.id, 'call');
    
    // Log immediate action
    storageService.addActivityLog(contact.id, {
      employeeName: currentUser ? currentUser.username : 'Collaborateur',
      actionType: 'call',
      summary: `Appel initié vers ${contact.phone}`
    });
    loadContacts();

    // Launch tel link in new window per user instruction
    window.open(`tel:${contact.phone.replace(/\s+/g, '')}`, '_blank');
  };

  const handleInitiateMail = (contact: Contact, eOrTemplate?: React.MouseEvent | EmailTemplate, _maybeTemplate?: EmailTemplate) => {
    if (eOrTemplate && 'stopPropagation' in eOrTemplate) {
      eOrTemplate.stopPropagation();
    }
    
    if (!contact.email) {
      alert(`Aucune adresse e-mail enregistrée pour ${contact.firstName} ${contact.lastName}.`);
      return;
    }

    let initialTplId: string | null = null;
    if (eOrTemplate && 'id' in eOrTemplate && 'body' in eOrTemplate) {
      initialTplId = (eOrTemplate as EmailTemplate).id;
    } else if (_maybeTemplate && 'id' in _maybeTemplate && 'body' in _maybeTemplate) {
      initialTplId = (_maybeTemplate as EmailTemplate).id;
    }

    setEmailPickerTemplateId(initialTplId);
    setEmailPickerContact(contact);
  };

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', backgroundColor: 'var(--bg-main)' }}>
      
      {/* Header Navigation Bar */}
      <Header
        currentTab={currentTab}
        onTabChange={setCurrentTab}
        onOpenImport={() => setIsImportOpen(true)}
        onOpenNewContact={() => setIsNewContactOpen(true)}
        onOpenLogin={() => setIsLoginOpen(true)}
        onSyncQweekle={handleSyncQweekle}
        isQweekleSyncing={isQweekleSyncing}
        qweekleSummary={qweekleSummary}
      />

      {/* Main Container */}
      <main style={{ flex: 1, maxWidth: '1680px', width: '100%', margin: '0 auto', padding: '10px 14px' }}>
        
        {!currentUser ? (
          <div style={{ textAlign: 'center', padding: '100px 20px' }}>
            <div style={{ marginBottom: '20px' }}>
              <Shield size={48} style={{ color: 'var(--text-muted)', margin: '0 auto' }} />
            </div>
            <h2 style={{ fontSize: '20px', color: 'var(--text-main)', marginBottom: '10px' }}>
              Accès Restreint
            </h2>
            <p style={{ color: 'var(--text-muted)', marginBottom: '20px' }}>
              Vous devez être connecté pour accéder aux données du CRM.
            </p>
            <button onClick={() => setIsLoginOpen(true)} className="btn btn-primary" style={{ margin: '0 auto' }}>
              Se connecter
            </button>
          </div>
        ) : (
          <>
            {currentTab === 'contacts' && (
              <div className="animate-fade-in">
                {!activeContactCategory ? (
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '60vh', gap: '24px' }}>
                    <h2 style={{ fontSize: '24px', color: 'var(--text-main)', marginBottom: '16px' }}>Sélectionnez une vue</h2>
                    <div style={{ display: 'flex', gap: '24px', flexWrap: 'wrap', justifyContent: 'center' }}>
                      <button
                        onClick={() => setActiveContactCategory('prospect')}
                        className="card card-hover"
                        style={{ padding: '40px', width: '300px', textAlign: 'center', cursor: 'pointer', border: '2px solid transparent', display: 'flex', flexDirection: 'column', gap: '16px' }}
                      >
                        <div style={{ fontSize: '48px' }}>🎯</div>
                        <h3 style={{ fontSize: '20px', color: 'var(--primary)', margin: 0 }}>Prospects</h3>
                        <p style={{ color: 'var(--text-muted)', margin: 0, fontSize: '14px' }}>Gérez vos nouveaux contacts, devis et relances.</p>
                      </button>
                      <button
                        onClick={() => setActiveContactCategory('project')}
                        className="card card-hover"
                        style={{ padding: '40px', width: '300px', textAlign: 'center', cursor: 'pointer', border: '2px solid transparent', display: 'flex', flexDirection: 'column', gap: '16px' }}
                      >
                        <div style={{ fontSize: '48px' }}>🚀</div>
                        <h3 style={{ fontSize: '20px', color: 'var(--primary)', margin: 0 }}>Projets en cours</h3>
                        <p style={{ color: 'var(--text-muted)', margin: 0, fontSize: '14px' }}>Suivez vos clients convertis et projets actifs.</p>
                      </button>
                      <button
                        onClick={() => setActiveContactCategory('qweekle')}
                        className="card card-hover"
                        style={{ padding: '40px', width: '300px', textAlign: 'center', cursor: 'pointer', border: '2px solid #A5B4FC', backgroundColor: '#FAF5FF', display: 'flex', flexDirection: 'column', gap: '16px' }}
                      >
                        <div style={{ fontSize: '48px' }}>🔗</div>
                        <h3 style={{ fontSize: '20px', color: '#3730A3', margin: 0 }}>Projets Qweekle</h3>
                        <p style={{ color: 'var(--text-muted)', margin: 0, fontSize: '14px' }}>
                          Uniquement les devis & ventes synchronisés depuis Qweekle ({contacts.filter(c => Boolean(c.qweekleMeta) && storageService.getStatusCategory(c.status) === 'project').length} actif(s)).
                        </p>
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div style={{ marginBottom: '16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
                      <div style={{ display: 'flex', alignItems: 'center' }}>
                        <button onClick={() => setActiveContactCategory(null)} className="btn btn-secondary" style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '6px 12px' }}>
                          &larr; Retour
                        </button>
                        <h2 style={{ display: 'inline-block', marginLeft: '16px', fontSize: '20px', color: 'var(--text-main)', margin: 0 }}>
                          {activeContactCategory === 'prospect'
                            ? '🎯 Prospects'
                            : activeContactCategory === 'qweekle'
                            ? '🔗 Projets Qweekle (uniquement)'
                            : '🚀 Projets en cours'}
                        </h2>
                      </div>
                      {activeContactCategory === 'qweekle' && (
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '12.5px', fontWeight: 600, color: 'var(--text-main)', cursor: 'pointer', backgroundColor: '#FFF', padding: '6px 12px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border)' }}>
                          <input
                            type="checkbox"
                            checked={qweekleShowPast}
                            onChange={(e) => setQweekleShowPast(e.target.checked)}
                          />
                          Inclure les Clients passés Qweekle ({contacts.filter(c => Boolean(c.qweekleMeta) && storageService.getStatusCategory(c.status) !== 'project').length})
                        </label>
                      )}
                    </div>
                    {activeContactCategory === 'prospect' ? (
                      <>
                        <ContactFilters
                          filters={filters}
                          onFilterChange={setFilters}
                          totalCount={contacts.filter(c => storageService.getStatusCategory(c.status) === activeContactCategory).length}
                          filteredCount={filteredContacts.length}
                        />

                        <ContactList
                          contacts={filteredContacts}
                          onSelectContact={(c) => setSelectedContact(c)}
                          onRefresh={loadContacts}
                          onQuickCall={(c, e) => handleInitiateCall(c, e)}
                          onQuickMail={(c, e) => handleInitiateMail(c, e)}
                          resetPaginationKey={JSON.stringify(filters)}
                        />
                      </>
                    ) : (
                      <ProjectsTableView
                        contacts={filteredContacts}
                        onContactClick={(c) => setSelectedContact(c)}
                        onRefresh={loadContacts}
                      />
                    )}
                  </>
                )}
              </div>
            )}

            {/* Tab 2: Rapports d'Activité */}
            {currentTab === 'reports' && (
              <div className="animate-fade-in">
                <ReportsView contacts={contacts} />
              </div>
            )}



            {/* Tab 4: Paramètres & Personnalisation */}
            {currentTab === 'settings' && (
              <div className="animate-fade-in">
                <SettingsView />
              </div>
            )}
          </>
        )}

      </main>

      {/* Footer */}
      <footer className="no-print" style={{ backgroundColor: 'var(--surface)', borderTop: '1px solid var(--border)', padding: '6px 14px', textAlign: 'center', fontSize: '11px', color: 'var(--text-muted)' }}>
        <strong>CRM Space Fun Games & Share & Fun</strong>
      </footer>

      {/* Modals & Overlays */}
      <VersionChecker />
      <LoginModal
        isOpen={isLoginOpen}
        onClose={() => setIsLoginOpen(false)}
      />

      <ImportModal
        isOpen={isImportOpen}
        onClose={() => setIsImportOpen(false)}
        onImportCompleted={loadContacts}
      />

      <NewContactModal
        isOpen={isNewContactOpen}
        onClose={() => setIsNewContactOpen(false)}
        onCreated={(newC) => {
          loadContacts();
          setSelectedContact(newC); // Auto open the contact card for the newly created contact
        }}
      />

      <ContactCardModal
        contact={selectedContact}
        isOpen={selectedContact !== null}
        onClose={() => setSelectedContact(null)}
        onUpdate={loadContacts}
        onInitiateCall={(c) => handleInitiateCall(c)}
        onInitiateMail={(c, template) => handleInitiateMail(c, template)}
      />

      <EmailTemplatePickerModal
        contact={emailPickerContact}
        isOpen={emailPickerContact !== null}
        initialTemplateId={emailPickerTemplateId || undefined}
        onClose={() => {
          setEmailPickerContact(null);
          setEmailPickerTemplateId(null);
        }}
        onMailSent={loadContacts}
      />

      <ReturnPromptModal
        onUpdate={loadContacts}
      />

    </div>
  );
};

export function App() {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
}

export default App;
