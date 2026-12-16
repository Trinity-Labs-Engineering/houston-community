import { useEffect, useState, type ReactNode } from 'react';
import { Pencil, Settings } from 'lucide-react';
import { connectHoustonApi, type BankMetadata, type BankSummary } from '../../lib/houstonApi';
import { FLAME_THEME_COLOR } from '../../lib/themeColorChoices';
import { BankWarningDialog } from './models/library/BankWarningDialog';
import { LibrarySelectionDialog } from './models/library/LibrarySelectionDialog';
import { PresetLibraryCard } from './models/library/PresetLibraryCard';
import { NameEntryModal } from './models/manager/managerBrowser';

type SnapshotSummary = BankSummary['snapshots'][number];

export function BankManager({ onClose, onSelect, onEdit, tabs }: {
  onClose: () => void;
  onSelect: (snapshot: SnapshotSummary) => void;
  onEdit?: (path: string) => void;
  tabs?: ReactNode;
}) {
  const [banks, setBanks] = useState<BankSummary[]>([]);
  const [selectedBankPath, setSelectedBankPath] = useState<string>();
  const [editing, setEditing] = useState<BankSummary | SnapshotSummary>();
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [warning, setWarning] = useState('');
  const bank = banks.find(item => item.path === selectedBankPath);

  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const api = await connectHoustonApi();
        const result = await api?.listBanks();
        if (!result?.ok) throw new Error(result?.error || 'Bank library unavailable.');
        if (current) setBanks(result.banks ?? []);
      } catch (error) {
        if (current) setWarning(error instanceof Error ? error.message : String(error));
      } finally {
        if (current) setLoading(false);
      }
    })();
    return () => { current = false; };
  }, []);

  const saveMetadata = async (metadata: BankMetadata) => {
    if (!editing) return;
    const bankPath = 'snapshots' in editing ? editing.path : bank?.path;
    const snapshotPath = 'snapshots' in editing ? undefined : editing.path;
    if (!bankPath) return;
    setEditing(undefined);
    try {
      const api = await connectHoustonApi();
      const result = await api?.updateBankMetadata(bankPath, metadata, snapshotPath);
      if (!result?.ok || !result.bankEditor) throw new Error(result?.error || 'Cannot save settings.');
      const updated = result.bankEditor;
      setBanks(current => current.map(item => item.path === updated.path ? updated : item));
    } catch (error) {
      setWarning(error instanceof Error ? error.message : String(error));
    }
  };

  const items = bank?.snapshots ?? banks;
  const search = query.trim().toLowerCase();
  return (
    <>
      <LibrarySelectionDialog open jamTheme prominentTitle accentColor={FLAME_THEME_COLOR}
        title={bank?.name ?? 'Bank Manager'} tabs={tabs}
        items={items.filter(item => [item.name, item.tag].some(value => value?.toLowerCase().includes(search)))}
        searchValue={query} onSearchChange={setQuery}
        searchPlaceholder={bank ? 'Search snapshots by name or tag…' : 'Search banks by name or tag…'}
        onClose={onClose}
        headerActions={bank && <button type="button" className="app-dialog-control"
          onClick={() => { setSelectedBankPath(undefined); setQuery(''); }}>All Banks</button>}
        onSelect={item => {
          if ('snapshots' in item) {
            setSelectedBankPath(item.path);
            setQuery('');
          } else onSelect(item);
        }}
        getItemKey={item => item.path}
        renderCard={item => {
          if (!('snapshots' in item)) return <PresetLibraryCard preset={item} detail={null} />;
          const count = `${item.snapshots.length} ${item.snapshots.length === 1 ? 'Snapshot' : 'Snapshots'}`;
          return <PresetLibraryCard
            preset={{ ...item, description: count }}
            detail={item.tag?.trim() ? <span className="shrink-0 rounded-lg bg-black/20 px-2 py-1 text-base">{count}</span> : null}
          />;
        }}
        renderItemActions={onEdit ? item => (
          <div className="absolute inset-x-0 top-0 flex flex-wrap justify-end gap-1 p-2">
            <button type="button" className="rounded-xl bg-zinc-800 p-3 text-white" title="Edit Settings"
              aria-label={`Edit settings for ${item.name}`} onClick={() => setEditing(item)}>
              <Settings aria-hidden="true" className="size-6" />
            </button>
            {!('snapshots' in item) && <button type="button" className="rounded-xl bg-zinc-800 p-3 text-white"
              title="Edit Snapshot" aria-label={`Edit Snapshot ${item.name}`} onClick={() => onEdit(item.path)}>
              <Pencil aria-hidden="true" className="size-6" />
            </button>}
          </div>
        ) : undefined}
        emptyTitle={loading ? 'Loading Banks…' : bank ? 'No Matching Snapshots' : 'No Matching Banks'}
        emptySubtitle={loading || query || bank ? '' : 'Choose Bank when creating a preset to save your first rig.'}
      />
      {editing && <NameEntryModal open
        title={'snapshots' in editing ? 'Bank Settings' : 'Snapshot Settings'}
        nameLabel={'snapshots' in editing ? 'Bank name' : 'Snapshot name'}
        initialName={editing.name} tagLabel="Tag" initialTag={editing.tag} initialColor={editing.color}
        showColorPicker confirmLabel="Save"
        onConfirm={saveMetadata} onClose={() => setEditing(undefined)}
      />}
      <BankWarningDialog message={warning} onClose={() => setWarning('')} />
    </>
  );
}
