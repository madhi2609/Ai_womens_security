import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Alert,
} from 'react-native';
import {
  addEmergencyContact,
  getEmergencyContacts,
  removeEmergencyContact,
  updateEmergencyContact,
} from '../services/safety';
import { isValidIndianMobile, normalizeIndianMobile } from '../services/validation';
import { useAuth } from '../context/AuthContext';

const mapContact = (contact) => ({
  id: contact.id,
  name: contact.name || '',
  phone: contact.phone || contact.phone_number || '',
});

const makeEmptyContact = () => ({
  id: `new-${Date.now()}-${Math.random()}`,
  name: '',
  phone: '',
});

export default function EmergencyContactsScreen() {
  const { user } = useAuth();
  const [userContacts, setUserContacts] = useState([]);
  const [contactsOwnerId, setContactsOwnerId] = useState(user?.id);
  const [validationErrors, setValidationErrors] = useState({});
  const visibleContacts = user?.id && contactsOwnerId === user.id ? userContacts : [];

  useEffect(() => {
    let active = true;
    setContactsOwnerId(user?.id);
    setUserContacts([]);
    setValidationErrors({});
    if (!user?.id) return () => { active = false; };

    getEmergencyContacts()
      .then((contacts) => {
        if (active && Array.isArray(contacts)) setUserContacts(contacts.map(mapContact));
      })
      .catch((error) => {
        if (active) console.warn('Failed to load emergency contacts:', error);
      });

    return () => { active = false; };
  }, [user?.id]);

  const persistContacts = async (contacts) => {
    const existing = (await getEmergencyContacts()).map(mapContact);
    const desiredIds = new Set(
      contacts
        .map((contact) => contact.id)
        .filter((id) => Number.isInteger(id)),
    );

    for (const saved of existing) {
      if (!desiredIds.has(saved.id)) {
        await removeEmergencyContact(saved.id);
      }
    }

    for (const contact of contacts) {
      const name = contact.name.trim();
      const phone = normalizeIndianMobile(contact.phone.trim());
      const saved = existing.find((item) => item.id === contact.id);
      if (saved) {
        if (saved.name !== name || saved.phone !== phone) {
          await updateEmergencyContact(contact.id, { name, phone });
        }
      } else {
        await addEmergencyContact({ name, phone });
      }
    }

    const savedContacts = (await getEmergencyContacts()).map(mapContact);
    setUserContacts(savedContacts);
    return savedContacts;
  };

  const handleSaveChanges = async () => {
    const errors = {};

    if (visibleContacts.length > 3) {
      Alert.alert('Validation Error', 'You can save up to 3 priority contacts.');
      return;
    }

    visibleContacts.forEach((contact, index) => {
      const priority = index + 1;
      if (!contact.name?.trim()) {
        errors[`${index}.name`] = `Name for Priority ${priority} is required`;
      }
      if (!contact.phone?.trim()) {
        errors[`${index}.phone`] = `Phone Number for Priority ${priority} is required`;
      }
    });

    if (Object.keys(errors).length > 0) {
      setValidationErrors(errors);
      Alert.alert('Validation Error', Object.values(errors)[0]);
      return;
    }

    const invalidPhoneIndex = visibleContacts.findIndex(
      (contact) => !isValidIndianMobile(contact.phone),
    );
    if (invalidPhoneIndex !== -1) {
      const fieldKey = `${invalidPhoneIndex}.phone`;
      const message = `Phone Number for Priority ${invalidPhoneIndex + 1} must be a valid Indian mobile number.`;
      setValidationErrors({ [fieldKey]: message });
      Alert.alert('Validation Error', message);
      return;
    }

    const phoneNumbers = visibleContacts.map((contact) => normalizeIndianMobile(contact.phone));
    if (new Set(phoneNumbers).size !== phoneNumbers.length) {
      const duplicateErrors = {};
      phoneNumbers.forEach((phoneNumber, index) => {
        if (phoneNumbers.filter((candidate) => candidate === phoneNumber).length > 1) {
          duplicateErrors[`${index}.phone`] = 'Each priority number must be unique.';
        }
      });
      setValidationErrors(duplicateErrors);
      Alert.alert('Validation Error', 'Each priority number must be unique.');
      return;
    }

    setValidationErrors({});
    try {
      await persistContacts(visibleContacts);
      Alert.alert('Saved', 'Emergency contacts successfully updated.');
    } catch (error) {
      const message = error?.message || 'Unable to save contacts. Please try again.';
      Alert.alert('Save Failed', message);
    }
  };

  const addContact = () => {
    if (visibleContacts.length >= 3) {
      Alert.alert('Limit Reached', 'You can save up to 3 emergency contacts.');
      return;
    }
    setUserContacts((prev) => [...prev, makeEmptyContact()]);
  };

  const updateContactField = (index, field, value) => {
    setValidationErrors((prev) => {
      const next = { ...prev };
      delete next[`${index}.${field}`];
      return next;
    });
    setUserContacts((prev) =>
      prev.map((c, i) => (i === index ? { ...c, [field]: value } : c))
    );
  };

  const deleteContact = (index) => {
    Alert.alert('Delete Contact', 'Are you sure you want to delete this contact?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          const remainingContacts = visibleContacts.filter((_, i) => i !== index);
          try {
            await persistContacts(remainingContacts);
            Alert.alert(
              'Deleted',
              'Emergency contact removed.',
            );
          } catch (error) {
            Alert.alert(
              'Delete Failed',
              error?.message || 'Unable to remove the contact. Please try again.',
            );
          }
        },
      },
    ]);
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.contentContainer}>
      <View style={styles.header}>
        <Text style={styles.title}>Emergency Contacts ({visibleContacts.length})</Text>
        <Text style={styles.subtitle}>
          Save up to 3 contacts to your account.
        </Text>
      </View>

      {/* Customizable contacts */}
      {visibleContacts.length === 0 && (
        <Text style={styles.emptyText}>No emergency contacts saved. Add a contact if you want one.</Text>
      )}
      {visibleContacts.map((contact, idx) => (
        <View key={contact.id} style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle}>Priority {idx + 1} Contact</Text>
            <TouchableOpacity onPress={() => deleteContact(idx)} style={styles.deleteButton}>
              <Text style={styles.deleteButtonText}>Delete</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.fieldRow}>
            <Text style={styles.fieldLabel}>Contact Name</Text>
            <TextInput
              style={[styles.input, validationErrors[`${idx}.name`] && styles.inputError]}
              placeholder="e.g. John Doe"
              value={contact.name}
              onChangeText={(v) => updateContactField(idx, 'name', v)}
            />
          </View>

          <View style={styles.fieldRow}>
            <Text style={styles.fieldLabel}>Phone Number</Text>
            <TextInput
              style={[styles.input, validationErrors[`${idx}.phone`] && styles.inputError]}
              placeholder="e.g. 9876543210 (10 digits)"
              keyboardType="phone-pad"
              value={contact.phone}
              onChangeText={(v) => updateContactField(idx, 'phone', v)}
            />
          </View>

        </View>
      ))}

      {/* Bottom Action Controls */}
      <View style={styles.actionsRow}>
        {visibleContacts.length < 3 && (
          <TouchableOpacity style={styles.addButton} onPress={addContact}>
            <Text style={styles.addButtonText}>+ Add Contact</Text>
          </TouchableOpacity>
        )}

        <TouchableOpacity style={styles.primaryButton} onPress={handleSaveChanges}>
          <Text style={styles.primaryButtonText}>Save Changes</Text>
        </TouchableOpacity>
      </View>

      <View style={{ height: 40 }} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f5f5f5' },
  contentContainer: { padding: 16, paddingBottom: 40 },
  header: { marginBottom: 16 },
  title: { fontSize: 20, fontWeight: '700', color: '#1a1a1a', marginBottom: 4 },
  subtitle: { fontSize: 13, color: '#666' },
  emptyText: { color: '#666', fontSize: 14, textAlign: 'center', paddingVertical: 24 },
  card: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 14,
    marginBottom: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 3,
    elevation: 2,
  },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  cardTitle: { fontSize: 15, fontWeight: '700', color: '#1a1a1a' },
  fieldRow: { marginBottom: 8 },
  fieldLabel: { fontSize: 12, color: '#555', marginBottom: 4, fontWeight: '600' },
  input: { backgroundColor: '#f8f8f8', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 14, borderWidth: 1, borderColor: '#ddd' },
  inputError: { borderColor: '#ff4d4d' },
  actionsRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 10, marginTop: 10 },
  addButton: { flex: 1, backgroundColor: '#4caf50', paddingVertical: 12, borderRadius: 10, alignItems: 'center' },
  addButtonText: { color: '#fff', fontWeight: '700' },
  primaryButton: { flex: 1, backgroundColor: '#2196f3', paddingVertical: 12, borderRadius: 10, alignItems: 'center' },
  primaryButtonText: { color: '#fff', fontWeight: '700' },
  deleteButton: { backgroundColor: 'transparent' },
  deleteButtonText: { color: '#ff5252', fontWeight: '700', fontSize: 13 },
});
