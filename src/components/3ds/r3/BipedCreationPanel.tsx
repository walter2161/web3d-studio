/**
 * BipedCreationPanel — the 3ds Max "Create Biped" rollout.
 *
 * Shown in the Create panel while Systems → Biped is armed. Edits the shared
 * bipedStore, which the viewport creation controller reads when the user
 * drag-releases to define the biped height.
 */

import { useEffect, useState } from 'react';
import { MaxRollout, MaxSpinner } from './MaxParamPanel';
import {
  getBipedParams,
  setBipedParams,
  resetBipedParams,
  subscribeBipedParams,
} from '../rig/bipedStore';
import { BipedBodyType, bipedBoneCount } from '../rig/biped';
import { cn } from '@/lib/utils';

const BODY_TYPES: Array<{ id: BipedBodyType; label: string }> = [
  { id: 'skeleton', label: 'Skeleton' },
  { id: 'male', label: 'Male' },
  { id: 'female', label: 'Female' },
  { id: 'classic', label: 'Classic' },
];

const Check = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) => (
  <label className="flex items-center gap-1 text-[10px] text-foreground/90 cursor-pointer">
    <input
      type="checkbox"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      className="w-[11px] h-[11px] accent-primary"
    />
    {label}
  </label>
);

export const BipedCreationPanel = () => {
  const [p, setP] = useState(getBipedParams());
  useEffect(() => subscribeBipedParams(setP), []);
  const set = (patch: Parameters<typeof setBipedParams>[0]) => setBipedParams(patch);

  return (
    <div className="space-y-[2px]">
      <MaxRollout title="Create Biped" defaultOpen>
        <div className="flex items-center gap-1">
          <span className="text-[10px] w-[52px] text-foreground/80">Root Name</span>
          <input
            value={p.rootName}
            onChange={(e) => set({ rootName: e.target.value })}
            className="flex-1 h-[16px] px-1 text-[10px] bg-background border border-panel-border outline-none"
          />
        </div>

        <div className="grid grid-cols-4 gap-[2px] pt-[2px]">
          {BODY_TYPES.map((b) => (
            <button
              key={b.id}
              onClick={() => set({ bodyType: b.id })}
              className={cn(
                'h-[17px] text-[10px] truncate',
                p.bodyType === b.id ? 'bevel-sunken bg-yellow-200 text-black' : 'bevel-raised hover:brightness-105',
              )}
            >
              {b.label}
            </button>
          ))}
        </div>

        <MaxSpinner label="Height" value={p.height} onChange={(v) => set({ height: v })} step={0.05} min={0.1} max={100} labelWidth={62} />
        <MaxSpinner label="Angle" value={p.angle} onChange={(v) => set({ angle: v })} step={5} min={-360} max={360} labelWidth={62} />

        <div className="flex flex-col gap-[2px] pt-[2px]">
          <Check label="Arms" checked={p.arms} onChange={(v) => set({ arms: v })} />
          <Check label="Triangle Pelvis" checked={p.trianglePelvis} onChange={(v) => set({ trianglePelvis: v })} />
          <Check label="Triangle Neck" checked={p.triangleNeck} onChange={(v) => set({ triangleNeck: v })} />
        </div>
      </MaxRollout>

      <MaxRollout title="Structure" defaultOpen>
        <MaxSpinner label="Neck Links" value={p.neckLinks} onChange={(v) => set({ neckLinks: v })} step={1} min={1} max={25} isInt labelWidth={78} />
        <MaxSpinner label="Spine Links" value={p.spineLinks} onChange={(v) => set({ spineLinks: v })} step={1} min={1} max={10} isInt labelWidth={78} />
        <MaxSpinner label="Leg Links" value={p.legLinks} onChange={(v) => set({ legLinks: v as 3 | 4 })} step={1} min={3} max={4} isInt labelWidth={78} />
        <MaxSpinner label="Tail Links" value={p.tailLinks} onChange={(v) => set({ tailLinks: v })} step={1} min={0} max={25} isInt labelWidth={78} />
        <MaxSpinner label="Ponytail1 Links" value={p.ponytail1Links} onChange={(v) => set({ ponytail1Links: v })} step={1} min={0} max={25} isInt labelWidth={78} />
        <MaxSpinner label="Ponytail2 Links" value={p.ponytail2Links} onChange={(v) => set({ ponytail2Links: v })} step={1} min={0} max={25} isInt labelWidth={78} />
        <MaxSpinner label="Fingers" value={p.fingers} onChange={(v) => set({ fingers: v })} step={1} min={0} max={5} isInt labelWidth={78} />
        <MaxSpinner label="Finger Links" value={p.fingerLinks} onChange={(v) => set({ fingerLinks: v })} step={1} min={1} max={3} isInt labelWidth={78} />
        <MaxSpinner label="Toes" value={p.toes} onChange={(v) => set({ toes: v })} step={1} min={1} max={5} isInt labelWidth={78} />
        <MaxSpinner label="Toe Links" value={p.toeLinks} onChange={(v) => set({ toeLinks: v })} step={1} min={1} max={3} isInt labelWidth={78} />
        <MaxSpinner label="Forearm Twist" value={p.forearmTwistLinks} onChange={(v) => set({ forearmTwistLinks: v })} step={1} min={0} max={10} isInt labelWidth={78} />
        <MaxSpinner label="Props" value={p.props} onChange={(v) => set({ props: v })} step={1} min={0} max={3} isInt labelWidth={78} />
        <MaxSpinner label="Ankle Attach" value={p.ankleAttach} onChange={(v) => set({ ankleAttach: v })} step={0.05} min={0} max={1} labelWidth={78} />
      </MaxRollout>

      <div className="flex items-center gap-1 px-1 pb-1">
        <button
          onClick={() =>
            window.dispatchEvent(new CustomEvent('r3-spawn-biped', { detail: { origin: [0, 0, 0], params: getBipedParams() } }))
          }
          className="h-[18px] flex-1 text-[10px] bevel-raised hover:brightness-105"
          title="Cria o biped na origem com os parâmetros atuais"
        >
          Create at Origin
        </button>
        <button onClick={resetBipedParams} className="h-[18px] px-2 text-[10px] bevel-raised hover:brightness-105">
          Reset
        </button>
      </div>
      <div className="px-1 pb-1 text-[10px] text-muted-foreground">
        {bipedBoneCount(p)} cadeias de ossos — clique e arraste no viewport para definir a altura.
      </div>
    </div>
  );
};
