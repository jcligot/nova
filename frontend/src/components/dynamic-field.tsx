import type { FieldDefinition } from '@annumica/shared';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { CountrySelect } from '@/components/country-select';
import { useState } from 'react';

interface DynamicFieldProps {
  field: FieldDefinition;
  value: string;
  onChange: (value: string) => void;
  readOnly?: boolean;
}

export function DynamicField({ field, value, onChange, readOnly }: DynamicFieldProps) {
  const [multiValues, setMultiValues] = useState<string[]>(
    field.type === 'multiselect' && value ? JSON.parse(value || '[]') : []
  );

  if (readOnly) {
    return <ReadOnlyField field={field} value={value} />;
  }

  switch (field.type) {
    case 'textarea':
      return (
        <Textarea
          placeholder={field.placeholder || ''}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      );

    case 'select':
      return (
        <Select value={value} onValueChange={onChange}>
          <SelectTrigger>
            <SelectValue placeholder={field.placeholder || 'Sélectionner...'} />
          </SelectTrigger>
          <SelectContent>
            {field.options?.map((opt) => (
              <SelectItem key={opt} value={opt}>
                {opt}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );

    case 'multiselect':
      return (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-1">
            {multiValues.map((v) => (
              <Badge key={v} variant="secondary" className="cursor-pointer" onClick={() => {
                const next = multiValues.filter((x) => x !== v);
                setMultiValues(next);
                onChange(JSON.stringify(next));
              }}>
                {v} ×
              </Badge>
            ))}
          </div>
          <Select
            value=""
            onValueChange={(v) => {
              if (!multiValues.includes(v)) {
                const next = [...multiValues, v];
                setMultiValues(next);
                onChange(JSON.stringify(next));
              }
            }}
          >
            <SelectTrigger>
              <SelectValue placeholder="Ajouter..." />
            </SelectTrigger>
            <SelectContent>
              {field.options
                ?.filter((opt) => !multiValues.includes(opt))
                .map((opt) => (
                  <SelectItem key={opt} value={opt}>
                    {opt}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
      );

    case 'boolean':
      return (
        <div className="flex items-center space-x-2">
          <Switch
            checked={value === 'true'}
            onCheckedChange={(checked) => onChange(String(checked))}
          />
          <Label>{value === 'true' ? 'Oui' : 'Non'}</Label>
        </div>
      );

    case 'date':
      return (
        <Input
          type="date"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={field.placeholder || ''}
        />
      );

    case 'number':
      return (
        <Input
          type="number"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={field.placeholder || ''}
        />
      );

    case 'email':
      return (
        <Input
          type="email"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={field.placeholder || ''}
        />
      );

    case 'url':
      return (
        <Input
          type="url"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={field.placeholder || ''}
        />
      );

    case 'phone':
      return (
        <Input
          type="tel"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={field.placeholder || ''}
        />
      );

    case 'pavillon':
      return (
        <CountrySelect
          value={value}
          onChange={onChange}
          placeholder={field.placeholder || 'Rechercher un pays...'}
        />
      );

    default:
      return (
        <Input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={field.placeholder || ''}
        />
      );
  }
}

function ReadOnlyField({ field, value }: { field: FieldDefinition; value: string }) {
  if (!value) return <span className="text-muted-foreground">—</span>;

  switch (field.type) {
    case 'boolean':
      return <Badge variant={value === 'true' ? 'default' : 'secondary'}>{value === 'true' ? 'Oui' : 'Non'}</Badge>;
    case 'multiselect':
      try {
        const items = JSON.parse(value);
        return (
          <div className="flex flex-wrap gap-1">
            {items.map((v: string) => (
              <Badge key={v} variant="secondary">{v}</Badge>
            ))}
          </div>
        );
      } catch {
        return <span>{value}</span>;
      }
    case 'url':
      return (
        <a href={value} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">
          {value}
        </a>
      );
    case 'email':
      return (
        <a href={`mailto:${value}`} className="text-primary hover:underline">
          {value}
        </a>
      );
    case 'pavillon':
      return <CountrySelect value={value} onChange={() => {}} readOnly />;
    default:
      return <span>{value}</span>;
  }
}
