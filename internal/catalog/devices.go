package catalog

import "fmt"

// DeviceSpec describes a single PC or Laptop slot inside AoL-Final-Tracer.pkt.
type DeviceSpec struct {
	ID      string `json:"id"`
	Type    string `json:"type"` // PC | Laptop
	Floor   string `json:"floor"`
	Room    string `json:"room"`
	Subnet  string `json:"subnet"`
	Gateway string `json:"gateway"`
	Note    string `json:"note,omitempty"`
}

// Devices returns all 87 client workstations from AoL-Final-Tracer.pkt in display order.
func Devices() []DeviceSpec {
	list := make([]DeviceSpec, 0, 87)

	// Lantai 3 - Gedung Lama (R. 301-310) - 10 PC + 1 Laptop Wireless = 11
	for i := 301; i <= 310; i++ {
		note := "Ruang Kelas"
		if i == 301 {
			note = "Demo PC Dosen"
		}
		list = append(list, DeviceSpec{
			ID:      fmt.Sprintf("PC-%d", i),
			Type:    "PC",
			Floor:   "Lantai 3",
			Room:    "Gedung Lama (R. 301-310)",
			Subnet:  "10.10.6.0/24",
			Gateway: "10.10.6.1",
			Note:    note,
		})
	}
	list = append(list, DeviceSpec{
		ID:      "LT-MHS-L3",
		Type:    "Laptop",
		Floor:   "Lantai 3",
		Room:    "Gedung Lama (R. 301-310)",
		Subnet:  "10.10.6.0/24",
		Gateway: "10.10.6.1",
		Note:    "Laptop Wireless L3",
	})

	// Lantai 3 - Zona Tengah (R. 311-315) - 5 PC
	for i := 311; i <= 315; i++ {
		list = append(list, DeviceSpec{
			ID:      fmt.Sprintf("PC-%d", i),
			Type:    "PC",
			Floor:   "Lantai 3",
			Room:    "Zona Tengah (R. 311-315)",
			Subnet:  "10.10.10.0/25",
			Gateway: "10.10.10.1",
			Note:    "Ruang Kelas",
		})
	}

	// Lantai 3 - Gedung Baru (R. 321-330A) - 11 PC
	for i := 321; i <= 330; i++ {
		list = append(list, DeviceSpec{
			ID:      fmt.Sprintf("PC-%d", i),
			Type:    "PC",
			Floor:   "Lantai 3",
			Room:    "Gedung Baru (R. 321-330A)",
			Subnet:  "10.10.7.0/24",
			Gateway: "10.10.7.1",
			Note:    "Ruang Kelas",
		})
	}
	list = append(list, DeviceSpec{
		ID:      "PC-330A",
		Type:    "PC",
		Floor:   "Lantai 3",
		Room:    "Gedung Baru (R. 321-330A)",
		Subnet:  "10.10.7.0/24",
		Gateway: "10.10.7.1",
		Note:    "Ruang 330A",
	})

	// Lantai 4 - Gedung Lama (R. 401-410) - 10 PC
	for i := 401; i <= 410; i++ {
		list = append(list, DeviceSpec{
			ID:      fmt.Sprintf("PC-%d", i),
			Type:    "PC",
			Floor:   "Lantai 4",
			Room:    "Gedung Lama (R. 401-410)",
			Subnet:  "10.10.8.0/24",
			Gateway: "10.10.8.1",
			Note:    "Ruang Kelas",
		})
	}

	// Lantai 4 - Zona Tengah (R. 411-415) - 7 PC
	for _, suf := range []string{"411A", "411B", "411C", "412", "413", "414", "415"} {
		list = append(list, DeviceSpec{
			ID:      "PC-" + suf,
			Type:    "PC",
			Floor:   "Lantai 4",
			Room:    "Zona Tengah (R. 411-415)",
			Subnet:  "10.10.10.128/25",
			Gateway: "10.10.10.129",
			Note:    "Ruang Kelas",
		})
	}

	// Lantai 4 - Gedung Baru (R. 421-431) - 11 PC
	for i := 421; i <= 431; i++ {
		list = append(list, DeviceSpec{
			ID:      fmt.Sprintf("PC-%d", i),
			Type:    "PC",
			Floor:   "Lantai 4",
			Room:    "Gedung Baru (R. 421-431)",
			Subnet:  "10.10.0.0/22",
			Gateway: "10.10.0.1",
			Note:    "Ruang Kelas",
		})
	}

	// Lantai 4 - Auditorium L4 - 5 PC + 1 Laptop Wireless = 6
	for _, suf := range []string{"4A", "4B", "4C", "4D", "4E"} {
		list = append(list, DeviceSpec{
			ID:      "PC-AUD-" + suf,
			Type:    "PC",
			Floor:   "Lantai 4",
			Room:    "Auditorium L4",
			Subnet:  "10.10.16.0/22",
			Gateway: "10.10.16.1",
			Note:    "PC Operator Aud",
		})
	}
	list = append(list, DeviceSpec{
		ID:      "LT-AUD-4",
		Type:    "Laptop",
		Floor:   "Lantai 4",
		Room:    "Auditorium L4",
		Subnet:  "10.10.16.0/22",
		Gateway: "10.10.16.1",
		Note:    "Laptop Wireless Aud",
	})

	// Lantai 5 - Gedung Lama (R. 501-510) - 10 PC
	for i := 501; i <= 510; i++ {
		list = append(list, DeviceSpec{
			ID:      fmt.Sprintf("PC-%d", i),
			Type:    "PC",
			Floor:   "Lantai 5",
			Room:    "Gedung Lama (R. 501-510)",
			Subnet:  "10.10.9.0/24",
			Gateway: "10.10.9.1",
			Note:    "Ruang Kelas",
		})
	}

	// Lantai 5 - Zona Tengah (R. 512-515) - 4 PC
	for i := 512; i <= 515; i++ {
		list = append(list, DeviceSpec{
			ID:      fmt.Sprintf("PC-%d", i),
			Type:    "PC",
			Floor:   "Lantai 5",
			Room:    "Zona Tengah (R. 512-515)",
			Subnet:  "10.10.11.0/25",
			Gateway: "10.10.11.1",
			Note:    "Ruang Kelas",
		})
	}

	// Lantai 5 - Ruang SAC - 2 PC
	for _, suf := range []string{"1", "2"} {
		list = append(list, DeviceSpec{
			ID:      "PC-SAC-" + suf,
			Type:    "PC",
			Floor:   "Lantai 5",
			Room:    "Ruang SAC (Student Advisory)",
			Subnet:  "10.10.12.64/28",
			Gateway: "10.10.12.65",
			Note:    "Workstation SAC",
		})
	}

	// Lantai 5 - Gedung Baru (R. 521-529) & Aud L5 - 9 + 1 = 10 PC
	for i := 521; i <= 529; i++ {
		list = append(list, DeviceSpec{
			ID:      fmt.Sprintf("PC-%d", i),
			Type:    "PC",
			Floor:   "Lantai 5",
			Room:    "Gedung Baru (R. 521-529) & Aud L5",
			Subnet:  "10.10.4.0/23",
			Gateway: "10.10.4.1",
			Note:    "Ruang Kelas",
		})
	}
	list = append(list, DeviceSpec{
		ID:      "PC-AUD-5",
		Type:    "PC",
		Floor:   "Lantai 5",
		Room:    "Gedung Baru (R. 521-529) & Aud L5",
		Subnet:  "10.10.4.0/23",
		Gateway: "10.10.4.1",
		Note:    "Balcony Aud L5",
	})

	return list
}

// ByID builds a lookup map from device ID to DeviceSpec.
func ByID() map[string]DeviceSpec {
	devs := Devices()
	out := make(map[string]DeviceSpec, len(devs))
	for _, d := range devs {
		out[d.ID] = d
	}
	return out
}
