// Order status timeline: one step per lifecycle stage, with the time it
// happened (from order_status_history).
import { Alert, Step, StepLabel, Stepper } from '@mui/material';
import { STATUS_LABEL } from '../api';

const STEPS = ['placed', 'confirmed', 'preparing', 'ready', 'picked_up', 'delivered'];

export default function StatusTimeline({ status, history = [] }) {
  const timeOf = {};
  for (const h of history) timeOf[h.new_status] = h.changed_at;

  if (status === 'cancelled') {
    return <Alert severity="error">Order cancelled{timeOf.cancelled ? ` at ${timeOf.cancelled.slice(11, 16)}` : ''}.</Alert>;
  }
  const active = STEPS.indexOf(status);
  return (
    <Stepper activeStep={status === 'delivered' ? STEPS.length : active + 1} alternativeLabel>
      {STEPS.map((s) => (
        <Step key={s} completed={STEPS.indexOf(s) <= active}>
          <StepLabel optional={timeOf[s] ? timeOf[s].slice(11, 16) : null}>{STATUS_LABEL[s]}</StepLabel>
        </Step>
      ))}
    </Stepper>
  );
}
