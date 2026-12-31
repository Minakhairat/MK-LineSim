# Core pack - 60 models for a factory floor

Every file is CC0 1.0, glTF 2.0 binary, materials and textures embedded. Units are metres.

`bbox` is measured from the file. `uniform_scale` is the factor to apply to all three axes so the model reaches real size, derived from the one real dimension named in `size_basis`. Where the model was already right, the factor is 1.000. Where no reference size could be established the factor is blank - measure it, do not guess.

`min_y` is the lowest vertex: 0.000 means the model already stands on the floor, a negative value means lift it by that much.

| file | model | category | bbox X x Y x Z (m) | min_y | scale | basis | tris | animated | clips |
|---|---|---|---|---|---|---|---|---|---|
| extras-injection-moulding-machine-250t.glb | Injection moulding machine 250 t with dryer and sprue picker | production-machines | 8.700 x 3.610 x 2.702 | 0.0 | x1.000 | model is already real scale: overall length stated in the source description | 880 | no | - |
| extras-hydraulic-press.glb | Hydraulic press, H-frame with motor and gauge | production-machines | 0.979 x 1.898 x 0.590 | -0.947 | x1.001 | H-frame workshop press, typical 1.9 m frame height | 19298 | no | - |
| cnc-milling-machine.glb | Cnc Milling Machine | production-machines | 1.711 x 1.927 x 1.607 | -0.969 | x1.349 | small vertical machining centre, typical 2.6 m height with enclosure | 19360 | no | - |
| metal-lathe-machine.glb | Metal Lathe Machine | production-machines | 1.882 x 1.341 x 0.605 | -0.665 | x1.063 | centre lathe with 1 m between centres, typical 2.0 m bed length | 19166 | no | - |
| drill-press.glb | Drill Press | production-machines | 0.771 x 1.886 x 1.199 | -0.942 | x0.954 | floor-standing pillar drill, typical 1.8 m height | 18776 | no | - |
| bench-grinder.glb | Bench Grinder | power-and-air-tools | 1.926 x 1.323 x 0.864 | -0.669 | x0.260 | 200 mm bench grinder, typical 0.5 m overall length | 18642 | no | - |
| welding-cart.glb | Welding Cart | production-machines | 0.838 x 1.563 x 0.655 | -0.002 | x0.576 | welding trolley, typical 0.9 m length | 18920 | no | - |
| conveyor-belt.glb | Conveyor Belt | conveyors-and-robots | 1.903 x 0.759 x 0.636 | -0.378 | x1.576 | single belt conveyor section, assumed 3 m module | 19904 | no | - |
| desktop-3d-printer.glb | Desktop 3D Printer | production-machines | 1.330 x 1.889 x 1.548 | -0.939 | x0.265 | desktop FDM printer, typical 0.5 m cube | 19978 | no | - |
| extras-assembly-conveyor.glb | Assembly conveyor with belt, gear motor and legs | conveyors-and-robots | 1.903 x 0.759 x 0.636 | -0.378 | x0.998 | conveyor is already real scale: measured 1.90 x 0.76 x 0.64 m, a bench-height line section | 19904 | no | - |
| extras-welding-robot-arm.glb | 6-axis welding robot arm with torch (arm only, no fencing) | conveyors-and-robots | 0.762 x 1.899 x 1.607 | -0.946 | x1.001 | robot is already real scale: measured 1.90 m tall, typical for a 6-axis welding arm | 19186 | no | - |
| industrial-robot-arm.glb | Industrial Robot Arm | conveyors-and-robots | 1.896 x 1.845 x 1.731 | -0.921 | x1.055 | industrial 6-axis arm, typical 2.0 m to the wrist | 19880 | no | - |
| collaborative-robot-arm.glb | Collaborative Robot Arm | conveyors-and-robots | 1.022 x 1.901 x 1.542 | -0.953 | x0.684 | cobot on a stand, typical 1.3 m | 18528 | no | - |
| forklift.glb | Forklift | material-handling | 0.730 x 1.421 x 1.899 | -0.713 | x1.843 | 3 t counterbalance forklift, typical 3.5 m to the fork heel | 19964 | no | - |
| pallet-jack.glb | Pallet Jack | material-handling | 0.822 x 1.907 x 1.778 | -0.957 | x0.839 | hand pallet truck, 1150 mm forks plus handle, 1.6 m overall | 19064 | no | - |
| hand-truck.glb | Hand Truck | material-handling | 0.593 x 1.403 x 0.693 | -0.0 | x0.855 | sack truck, typical 1.2 m height | 13220 | no | - |
| industrial-storage-cart.glb | Industrial Storage Cart | material-handling | 1.603 x 1.377 x 1.103 | 0.002 | x0.624 | shelf trolley, typical 1.0 m length | 18902 | no | - |
| wooden-pallet.glb | Wooden Pallet | material-handling | 1.909 x 0.325 x 1.675 | -0.161 | x0.629 | ISO 1 pallet 1200 x 800 mm | 19230 | no | - |
| wooden-shipping-pallet.glb | Wooden Shipping Pallet | material-handling | 1.902 x 0.323 x 1.568 | -0.167 | x0.631 | ISO 1 pallet 1200 x 800 mm | 19380 | no | - |
| warehouse-pallet-rack.glb | Warehouse Pallet Rack | material-handling | 1.289 x 1.912 x 0.561 | -0.968 | x1.412 | single pallet rack bay, 2.7 m beam height | 19222 | no | - |
| industrial-steel-shelving.glb | Industrial Steel Shelving | material-handling | 0.974 x 1.900 x 0.446 | 0.0 | x1.053 | shelving bay 2.0 m wide | 4348 | no | - |
| wooden-crate.glb | Wooden Crate | material-handling | 1.917 x 1.426 x 1.688 | -0.712 | x0.417 | export crate, typical 0.8 m | 18962 | no | - |
| green-metal-dumpster.glb | Green Metal Dumpster | material-handling | 1.920 x 1.718 x 1.245 | -0.866 | x0.938 | 4 m3 skip, typical 1.8 m body length | 19462 | no | - |
| blue-plastic-barrel.glb | Blue Plastic Barrel | material-handling | 1.364 x 1.890 x 1.383 | -0.949 | x0.466 | 200 l drum, 0.58 m diameter x 0.88 m high | 19768 | no | - |
| red-hazard-oil-drum.glb | Red Hazard Oil Drum | material-handling | 0.563 x 0.880 x 0.563 | -0.007 | x1.000 | 200 l drum, 0.58 m diameter x 0.88 m high | 2682 | no | - |
| overhead-crane-hoist.glb | Overhead Crane Hoist | material-handling | 12.492 x 5.095 x 4.000 | -3.884 | x0.048 | 1 t wire rope hoist body, typical 0.6 m | 19433 | no | - |
| lumber-stack.glb | Lumber Stack | material-handling | 1.927 x 0.604 x 1.033 | -0.302 | x1.557 | pack of timber, typical 3 m lengths | 19010 | no | - |
| claw-hammer.glb | Claw Hammer | hand-tools | 0.234 x 1.901 x 0.844 | -0.948 | x0.174 | 16 oz claw hammer, 330 mm | 19878 | no | - |
| ball-peen-hammer.glb | Ball Peen Hammer | hand-tools | 0.273 x 1.896 x 0.794 | -0.942 | x0.169 | ball peen hammer, 320 mm | 19640 | no | - |
| sledgehammer.glb | Sledgehammer | hand-tools | 0.437 x 1.887 x 0.786 | -0.946 | x0.477 | 3 kg sledge, 900 mm handle | 19768 | no | - |
| adjustable-wrench.glb | Adjustable Wrench | hand-tools | 0.165 x 1.905 x 0.521 | -0.95 | x0.131 | 200 mm adjustable wrench | 19826 | no | - |
| pipe-wrench.glb | Pipe Wrench | hand-tools | 0.202 x 1.907 x 0.553 | -0.949 | x0.236 | 450 mm pipe wrench | 19876 | no | - |
| socket-wrench.glb | Socket Wrench | hand-tools | 0.513 x 1.905 x 0.514 | -0.957 | x0.157 | 1/2 in ratchet, 300 mm | 19200 | no | - |
| phillips-screwdriver.glb | Phillips Screwdriver | hand-tools | 1.508 x 0.382 x 1.907 | -0.191 | x0.131 | PH2 x 100 mm screwdriver | 19252 | no | - |
| pliers.glb | Pliers | hand-tools | 0.055 x 0.180 x 0.018 | -0.13 | x1.111 | 180 mm combination pliers | 4540 | no | - |
| tape-measure.glb | Tape Measure | hand-tools | 1.897 x 1.609 x 0.843 | -0.807 | x0.042 | 5 m tape measure case | 19980 | no | - |
| bench-vise.glb | Bench Vise | hand-tools | 1.901 x 1.222 x 1.043 | -0.611 | x0.210 | 150 mm bench vice, 400 mm overall | 18962 | no | - |
| impact-driver.glb | Impact Driver | hand-tools | 0.624 x 1.896 x 1.525 | -0.948 | x0.132 | 1/2 in impact wrench, 250 mm body | 19782 | no | - |
| cordless-drill.glb | Cordless Drill | power-and-air-tools | 0.598 x 1.742 x 1.889 | -0.869 | x0.132 | 18 V drill driver, 250 mm | 19568 | no | - |
| nail-gun.glb | Nail Gun | power-and-air-tools | 0.474 x 1.893 x 1.456 | -0.951 | x0.185 | framing nailer, 350 mm | 18778 | no | - |
| portable-generator.glb | Portable Generator | electrical | 1.607 x 1.560 x 1.898 | -0.78 | x0.369 | 5 kVA portable generator, 700 mm | 19982 | no | - |
| electrical-substation.glb | Electrical Substation | electrical | 1.362 x 1.370 x 1.905 | -0.728 | x3.150 | package substation, typical 6 m long | 19838 | no | - |
| digital-multimeter.glb | Digital Multimeter | pipes-valves-fittings | 1.158 x 1.903 x 0.491 | -0.95 | x0.105 | handheld multimeter, 200 mm | 19048 | no | - |
| industrial-warning-beacon.glb | Industrial Warning Beacon | electrical | 0.589 x 1.900 x 0.589 | 0.0 | x0.079 | rotating beacon, 150 mm | 154 | no | - |
| yellow-hard-hat.glb | Yellow Hard Hat | safety-and-signage | 1.647 x 1.227 x 1.908 | -0.608 | x0.157 | hard hat, 300 mm long | 18710 | no | - |
| orange-traffic-cone.glb | Orange Traffic Cone | safety-and-signage | 1.271 x 1.891 x 1.261 | -0.946 | x0.397 | 750 mm traffic cone | 19368 | no | - |
| road-barricade.glb | Road Barricade | safety-and-signage | 1.897 x 1.194 x 0.628 | -0.598 | x1.054 | 2 m barricade | 19564 | no | - |
| 40-foot-shipping-container.glb | 40 Foot Shipping Container | material-handling | 1.900 x 0.776 x 0.796 | -0.383 | x6.416 | ISO 40 ft container, 12.192 m long | 18664 | no | - |
| shipping-container.glb | Shipping Container | material-handling | 1.698 x 1.880 x 1.849 | -0.94 | x3.223 | ISO 20 ft container, 6.058 m long (assumed 20 ft) | 19178 | no | - |
| container-truck.glb | Container Truck | material-handling | 0.541 x 0.719 x 1.893 | -0.36 | x8.716 | tractor unit with 40 ft container, 16.5 m overall | 19496 | no | - |
| industrial-factory-building.glb | Industrial Factory Building | building-structure | 1.909 x 1.335 x 0.958 | -0.674 | x31.430 | single-storey factory shell, assumed 60 m long | 18996 | no | - |
| industrial-metal-warehouse.glb | Industrial Metal Warehouse | building-structure | 1.909 x 0.814 x 1.402 | -0.401 | x31.430 | single-storey warehouse shell, assumed 60 m long | 19362 | no | - |
| steel-scaffolding-section.glb | Steel Scaffolding Section | building-structure | 0.880 x 1.913 x 0.832 | -0.946 | x1.045 | 2 m scaffold bay | 19476 | no | - |
| steel-i-beam.glb | Steel I Beam | building-structure | 1.878 x 0.746 x 0.784 | -0.373 | x0.532 | 1 m sample length of an I-beam | 19734 | no | - |
| wooden-workbench.glb | Wooden Workbench | workbenches-and-storage | 1.906 x 1.901 x 1.287 | -0.951 | x1.049 | 2 m workbench | 19244 | no | - |
| metal-tool-chest.glb | Metal Tool Chest | material-handling | 0.685 x 0.652 x 0.407 | 0.001 | x1.460 | rolling tool chest, 1 m wide | 13360 | no | - |
| person-factory-worker.glb | Factory Worker (standing) | people | 0.858 x 1.893 x 0.391 | -0.943 | x1.004 | adult in workwear, 1.9 m tall | 18640 | no | - |
| person-line-worker.glb | Line Worker (standing) | people | 0.776 x 1.907 x 0.357 | -0.955 | x0.996 | adult in workwear, 1.9 m tall | 19146 | no | - |
| person-warehouse-worker.glb | Warehouse Worker (standing) | people | 0.746 x 1.898 x 0.507 | -0.947 | x1.001 | adult in workwear, 1.9 m tall | 19068 | no | - |
| person-engineer-character.glb | Engineer Character (standing) | people | 0.735 x 1.901 x 0.518 | -0.946 | x0.999 | adult, 1.9 m tall | 19420 | no | - |
| animated-corrywick-garage-mechanic.glb | Corrywick - Garage Mechanic (animated) | people | 0.820 x 2.005 x 0.712 | 0.0 | x0.948 | adult, 1.9 m tall | 6814 | yes | Idle; Walk; Run; Jump; Wave; Talk; Tighten; LookOver |
| animated-corrywick-sawmill-worker.glb | Corrywick - Sawmill Worker (animated) | people | 0.843 x 1.880 x 1.244 | 0.0 | x1.011 | adult, 1.9 m tall | 6578 | yes | Idle; Walk; Run; Jump; Wave; Talk; CheckBoard; WipeBrow |
| animated-corrywick-dock-marshaller.glb | Corrywick - Dock Marshaller (animated) | people | 0.806 x 1.945 x 0.859 | 0.0 | x0.977 | adult, 1.9 m tall | 7504 | yes | Idle; Walk; Run; Jump; Wave; Talk; GuideIn; Stop |
| animated-corrywick-quarry-worker.glb | Corrywick - Quarry Worker (animated) | people | 0.855 x 1.880 x 0.911 | 0.0 | x1.011 | adult, 1.9 m tall | 7652 | yes | Idle; Walk; Run; Jump; Wave; Talk; Pick; WipeBrow |