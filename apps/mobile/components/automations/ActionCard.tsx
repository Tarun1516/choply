// One prepared piece of work: what would change, then approve, dismiss or undo.
import { useState } from 'react';
import { Alert, Share, StyleSheet, View } from 'react-native';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Card from '@/components/Card';
import Chip from '@/components/Chip';
import { Meta, StatusPill } from '@/components/ui';
import { decideCard, type AgentCardData } from '@/lib/automationsApi';
import { spacing } from '@/lib/theme/tokens';

export default function ActionCard({ card, onChange }: { card: AgentCardData; onChange: (card: AgentCardData) => void }) {
  const [busy, setBusy] = useState(false);
  const changes = card.actions.length > 0;
  const [option, setOption] = useState(0);
  const choices = card.status === 'pending' && (card.options?.length ?? 0) > 1 ? card.options! : null;
  // Deleting or ordering is never done without a plain yes.
  const serious = card.actions.some((a) => a.type === 'recipe.merge' || a.type === 'order.draft');

  const decide = async (decision: 'approve' | 'dismiss' | 'undo') => {
    setBusy(true);
    try {
      const res = await decideCard(card.id, decision, decision === 'approve' && choices ? option : undefined);
      onChange({ ...card, status: res.status, outcome: res.outcome ?? card.outcome, decidedBy: decision === 'approve' ? 'user' : card.decidedBy });
      if (res.skipped?.length) Alert.alert('Some things were left as they were', res.skipped.join('\n'));
    } catch (e) {
      Alert.alert('That did not work', e instanceof Error ? e.message : 'Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <View style={styles.body}>
        <AppText variant="titleMedium">{card.title}</AppText>
        <Meta>{card.summary}</Meta>

        {card.lines.filter((line) => !choices?.some((c) => c.label === line.text)).map((line, i) => (
          <View key={`${line.text}-${i}`} style={styles.line}>
            <AppText variant="body">{line.text}</AppText>
            {line.detail ? <Meta>{line.detail}</Meta> : null}
          </View>
        ))}

        {choices?.map((c, i) => {
          const detail = card.lines.find((line) => line.text === c.label)?.detail;
          return (
            <View key={c.label} style={styles.choice}>
              <Chip label={c.label} selected={option === i} onPress={() => setOption(i)} />
              {detail ? <Meta>{detail}</Meta> : null}
            </View>
          );
        })}

        {card.status === 'approved' ? (
          <StatusPill
            icon="circle-check"
            tone="ok"
            label={`${card.decidedBy === 'auto' ? 'Done by Uneats' : 'Done'}${card.outcome?.verified ? ', checked' : ''}`}
          />
        ) : null}
        {card.status === 'approved' && card.outcome?.skipped.map((s) => <Meta key={s}>{s}</Meta>)}
        {card.status === 'pending' && serious ? <Meta>Nothing happens until you confirm.</Meta> : null}
        {card.status === 'undone' ? <StatusPill icon="circle-minus" label="Undone" /> : null}
        {card.status === 'dismissed' ? <StatusPill icon="circle-minus" label="Dismissed" /> : null}

        <View style={styles.actions}>
          {card.message ? (
            <Button label="Share" variant="outline" small inline onPress={() => void Share.share({ message: card.message! }).catch(() => undefined)} />
          ) : null}
          {card.status === 'pending' ? (
            <>
              {changes ? <Button label={serious ? 'Confirm' : 'Approve'} variant="support" small inline loading={busy} onPress={() => void decide('approve')} /> : null}
              <Button label={changes ? 'Not now' : 'Clear'} variant="quiet" small inline disabled={busy} onPress={() => void decide('dismiss')} />
            </>
          ) : null}
          {card.status === 'approved' && changes ? (
            <Button label="Undo" variant="outline" small inline loading={busy} onPress={() => void decide('undo')} />
          ) : null}
        </View>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing[2] },
  line: { gap: spacing[1] },
  choice: { gap: spacing[1], alignItems: 'flex-start' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
});
