import torch
import torch.nn as nn
import torch.nn.functional as F

# --- Attention (SE) ---
class SE(nn.Module):
    def __init__(self, c, r=16):
        super().__init__()
        h = max(1, c // r)
        self.avg = nn.AdaptiveAvgPool2d(1)
        self.fc  = nn.Sequential(
            nn.Conv2d(c, h, 1, bias=False), nn.ReLU(inplace=True),
            nn.Conv2d(h, c, 1, bias=False), nn.Sigmoid()
        )
    def forward(self, x):
        return x * self.fc(self.avg(x))  # channel-wise gate

#SPD downsample: PixelUnshuffle -> 1x1 mix -> 3x3 conv ---
class SPDDown(nn.Module):
    def __init__(self, cin, cout, r=2, mid_ratio=0.5):
        super().__init__()
        self.s2d = nn.PixelUnshuffle(r)               # (B,C,H,W)->(B,C*r^2,H/r,W/r)
        mid = max(1, int(cin * (r*r) * mid_ratio))    # compress after channel explosion
        self.mix = nn.Sequential(
            nn.Conv2d(cin*(r*r), mid, 1, bias=False),
            nn.BatchNorm2d(mid), nn.ReLU(inplace=True),
        )
        self.conv = nn.Sequential(
            nn.Conv2d(mid, cout, 3, padding=1, bias=False),
            nn.BatchNorm2d(cout), nn.ReLU(inplace=True),
        )
    def forward(self, x):
        x = self.s2d(x)
        x = self.mix(x)
        x = self.conv(x)
        return x

#Basic block (pre-act), optional SPD when stride=2
class SPDBlock(nn.Module):
    def __init__(self, cin, cout, stride=1, use_se=True):
        super().__init__()
        self.pre1 = nn.Sequential(nn.BatchNorm2d(cin), nn.ReLU(inplace=True))
        self.conv1 = nn.Conv2d(cin, cout, 3, padding=1, bias=False)

        self.pre2 = nn.Sequential(nn.BatchNorm2d(cout), nn.ReLU(inplace=True))
        self.spd   = SPDDown(cout, cout, r=2) if stride == 2 else None  # downsample path
        self.conv2 = nn.Conv2d(cout, cout, 3, padding=1, bias=False)
        self.bn2   = nn.BatchNorm2d(cout)

        self.se = SE(cout) if use_se else nn.Identity()

                if stride == 2:
            self.skip = nn.Sequential(SPDDown(cin, cout, r=2), nn.BatchNorm2d(cout))
        elif cin != cout:
            self.skip = nn.Sequential(nn.Conv2d(cin, cout, 1, bias=False),
                                      nn.BatchNorm2d(cout))
        else:
            self.skip = nn.Identity()

    def forward(self, x):
        idn = self.skip(x)

        y = self.pre1(x)
        y = self.conv1(y)

        y = self.pre2(y)
        if self.spd is not None:
            y = self.spd(y)         # halve H,W via SPD
        y = self.conv2(y)
        y = self.bn2(y)

        y = self.se(y)              # attention after convs
        return y + idn              # residual add

# --- Tiny backbone with SPD in downsample blocks ---
class SPDBackbone(nn.Module):
    def __init__(self, layers=(1,1,1,1), emb_dim=512, use_se=True):
        super().__init__()
        self.stem = nn.Sequential(
            nn.Conv2d(3, 64, 3, padding=1, bias=False),
            nn.BatchNorm2d(64), nn.ReLU(inplace=True)
        )
        self.in_ch = 64
        self.layer1 = self._make_stage(64,  layers[0], stride=2, use_se=use_se)
        self.layer2 = self._make_stage(128, layers[1], stride=2, use_se=use_se)
        self.layer3 = self._make_stage(256, layers[2], stride=2, use_se=use_se)
        self.layer4 = self._make_stage(512, layers[3], stride=2, use_se=use_se)

        self.tail = nn.Sequential(
            nn.BatchNorm2d(512), nn.ReLU(inplace=True),
            nn.AdaptiveAvgPool2d(1)
        )
        self.fc   = nn.Linear(512, emb_dim, bias=False)
        self.bnneck = nn.BatchNorm1d(emb_dim)
        nn.init.constant_(self.bnneck.weight, 1.0)
        self.bnneck.weight.requires_grad = False  # typical for FR

    def _make_stage(self, cout, nblocks, stride, use_se):
        blocks = [SPDBlock(self.in_ch, cout, stride=stride, use_se=use_se)]
        self.in_ch = cout
        for _ in range(nblocks - 1):
            blocks.append(SPDBlock(self.in_ch, cout, stride=1, use_se=use_se))
        return nn.Sequential(*blocks)

    def forward(self, x):
        x = self.stem(x)              # (B,64,H,W)
        x = self.layer1(x)            # H/2
        x = self.layer2(x)            # H/4
        x = self.layer3(x)            # H/8
        x = self.layer4(x)            # H/16
        x = self.tail(x).flatten(1)   # (B,512)
        x = self.fc(x)                # (B,emb_dim)
        x = self.bnneck(x)            # BNNeck
        return x

# ---quick test ---
def iresnet101_spd_simple(emb_dim=512):
    # Depth (3,13,30,3) → heavy; keep it small if you like (e.g., 1,2,3,1)
    return SPDBackbone(layers=(3,13,30,3), emb_dim=emb_dim, use_se=True)

if __name__ == "__main__":
    model = SPDBackbone(layers=(1,1,1,1), emb_dim=512)     x = torch.randn(2, 3, 112, 112)
    y = model(x)
    print(y.shape)  # -> (2, 512)
